package com.payguard.payment.admin;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.PartitionInfo;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.header.Header;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.ConsumerFactory;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.KafkaHeaders;
import org.springframework.stereotype.Service;

import com.payguard.events.EventTypes;
import com.payguard.events.Topics;
import com.payguard.payment.api.dto.DltTopicInfo;
import com.payguard.platform.kafka.HeaderValues;
import com.payguard.platform.web.ApiException;

/**
 * Operations tooling for dead-letter topics: list them with counts, peek at failed records (with the exception
 * that sent them there) and replay them to their original topic once the cause is fixed. A dedicated consumer
 * group tracks what has already been replayed, so each record is replayed at most once.
 */
@Service
public class DltAdminService {

    static final String REPLAY_GROUP = "payguard-dlt-replayer";

    private static final Logger log = LoggerFactory.getLogger(DltAdminService.class);
    private static final Pattern DLT_NAME = Pattern.compile("payguard\\.[a-z.]+\\.DLT");
    private static final Duration POLL = Duration.ofMillis(500);

    private final KafkaAdmin kafkaAdmin;
    private final ConsumerFactory<String, String> consumers;
    private final KafkaTemplate<String, String> kafka;

    public DltAdminService(KafkaAdmin kafkaAdmin, ConsumerFactory<String, String> consumers,
                           KafkaTemplate<String, String> kafka) {
        this.kafkaAdmin = kafkaAdmin;
        this.consumers = consumers;
        this.kafka = kafka;
    }

    public List<DltTopicInfo> list() {
        try (AdminClient admin = AdminClient.create(kafkaAdmin.getConfigurationProperties());
             Consumer<String, String> consumer = newConsumer(null)) {
            Set<String> topics = admin.listTopics().names().get(10, TimeUnit.SECONDS);
            Map<TopicPartition, OffsetAndMetadata> committed = admin.listConsumerGroupOffsets(REPLAY_GROUP)
                    .partitionsToOffsetAndMetadata().get(10, TimeUnit.SECONDS);
            List<DltTopicInfo> result = new ArrayList<>();
            for (String topic : topics.stream().filter(Topics::isDlt).sorted().toList()) {
                List<TopicPartition> partitions = partitions(consumer, topic);
                Map<TopicPartition, Long> begin = consumer.beginningOffsets(partitions);
                Map<TopicPartition, Long> end = consumer.endOffsets(partitions);
                long total = 0;
                long pending = 0;
                for (TopicPartition tp : partitions) {
                    long first = begin.getOrDefault(tp, 0L);
                    long last = end.getOrDefault(tp, 0L);
                    OffsetAndMetadata done = committed.get(tp);
                    long replayedUpTo = done == null ? first : Math.max(first, done.offset());
                    total += last - first;
                    pending += Math.max(0, last - replayedUpTo);
                }
                result.add(new DltTopicInfo(topic, Topics.originalOf(topic), total, pending));
            }
            return result;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw ApiException.unavailable("KAFKA_UNAVAILABLE", "Interrupted while reading Kafka metadata");
        } catch (Exception e) {
            log.warn("Could not list dead-letter topics", e);
            throw ApiException.unavailable("KAFKA_UNAVAILABLE", "Kafka is not reachable right now");
        }
    }

    /** Pending (not yet replayed) records, without committing anything. */
    public List<DltTopicInfo.Message> peek(String dltTopic, int limit) {
        validate(dltTopic);
        try (Consumer<String, String> consumer = newConsumer(REPLAY_GROUP)) {
            List<ConsumerRecord<String, String>> records = readPending(consumer, dltTopic, limit);
            return records.stream().map(DltAdminService::toMessage).toList();
        }
    }

    /** Re-publishes pending records to the original topic and marks them replayed. */
    public DltTopicInfo.ReplayResult replay(String dltTopic, int limit) {
        validate(dltTopic);
        String original = Topics.originalOf(dltTopic);
        try (Consumer<String, String> consumer = newConsumer(REPLAY_GROUP)) {
            List<ConsumerRecord<String, String>> records = readPending(consumer, dltTopic, limit);
            Map<TopicPartition, OffsetAndMetadata> progress = new HashMap<>();
            int replayed = 0;
            for (ConsumerRecord<String, String> record : records) {
                RecordHeaders headers = new RecordHeaders();
                for (Header header : record.headers()) {
                    if (!header.key().startsWith("kafka_dlt-")) {
                        headers.add(header);
                    }
                }
                kafka.send(new ProducerRecord<>(original, null, record.key(), record.value(), headers))
                        .get(10, TimeUnit.SECONDS);
                progress.put(new TopicPartition(record.topic(), record.partition()),
                        new OffsetAndMetadata(record.offset() + 1));
                replayed++;
            }
            if (!progress.isEmpty()) {
                consumer.commitSync(progress);
            }
            log.info("Replayed {} records from {} to {}", replayed, dltTopic, original);
            return new DltTopicInfo.ReplayResult(dltTopic, replayed);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw ApiException.unavailable("KAFKA_UNAVAILABLE", "Interrupted while replaying");
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            log.warn("Replay of {} failed", dltTopic, e);
            throw ApiException.unavailable("REPLAY_FAILED", "Replay failed: " + e.getMessage());
        }
    }

    private List<ConsumerRecord<String, String>> readPending(Consumer<String, String> consumer, String topic,
                                                             int limit) {
        List<TopicPartition> partitions = partitions(consumer, topic);
        if (partitions.isEmpty()) {
            throw ApiException.notFound("Topic " + topic + " does not exist");
        }
        consumer.assign(partitions);
        Map<TopicPartition, OffsetAndMetadata> committed = consumer.committed(Set.copyOf(partitions));
        Map<TopicPartition, Long> end = consumer.endOffsets(partitions);
        for (TopicPartition tp : partitions) {
            OffsetAndMetadata done = committed.get(tp);
            if (done == null) {
                consumer.seekToBeginning(List.of(tp));
            } else {
                consumer.seek(tp, done.offset());
            }
        }
        List<ConsumerRecord<String, String>> result = new ArrayList<>();
        Instant deadline = Instant.now().plusSeconds(5);
        while (result.size() < limit && Instant.now().isBefore(deadline) && !caughtUp(consumer, partitions, end)) {
            for (ConsumerRecord<String, String> record : consumer.poll(POLL)) {
                if (result.size() < limit) {
                    result.add(record);
                }
            }
        }
        return result;
    }

    private static boolean caughtUp(Consumer<String, String> consumer, List<TopicPartition> partitions,
                                    Map<TopicPartition, Long> end) {
        for (TopicPartition tp : partitions) {
            if (consumer.position(tp) < end.getOrDefault(tp, 0L)) {
                return false;
            }
        }
        return true;
    }

    private static List<TopicPartition> partitions(Consumer<String, String> consumer, String topic) {
        List<PartitionInfo> infos = consumer.partitionsFor(topic);
        if (infos == null) {
            return List.of();
        }
        return infos.stream().map(p -> new TopicPartition(p.topic(), p.partition())).toList();
    }

    private Consumer<String, String> newConsumer(String groupId) {
        Properties overrides = new Properties();
        overrides.put(ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, "false");
        overrides.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest");
        overrides.put(ConsumerConfig.MAX_POLL_RECORDS_CONFIG, "100");
        return consumers.createConsumer(groupId, "dlt-admin", null, overrides);
    }

    private static void validate(String dltTopic) {
        if (dltTopic == null || !DLT_NAME.matcher(dltTopic).matches()) {
            throw ApiException.badRequest("INVALID_TOPIC", "Only PayGuard dead-letter topics (*.DLT) are allowed");
        }
    }

    private static DltTopicInfo.Message toMessage(ConsumerRecord<String, String> record) {
        return new DltTopicInfo.Message(
                record.partition(),
                record.offset(),
                record.key(),
                HeaderValues.lastString(record.headers(), EventTypes.HEADER_EVENT_TYPE),
                HeaderValues.lastString(record.headers(), EventTypes.HEADER_EVENT_ID),
                Instant.ofEpochMilli(record.timestamp()),
                HeaderValues.lastString(record.headers(), KafkaHeaders.DLT_EXCEPTION_MESSAGE),
                record.value());
    }
}
