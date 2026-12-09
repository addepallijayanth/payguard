package com.payguard.copilot.knowledge;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.document.Document;
import org.springframework.ai.transformer.splitter.TokenTextSplitter;
import org.springframework.ai.vectorstore.SearchRequest;
import org.springframework.ai.vectorstore.VectorStore;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.payguard.copilot.config.CopilotProperties;

/**
 * Retrieval-Augmented Generation knowledge base: the fraud playbooks and analyst SOPs in
 * {@code classpath:knowledge/*.md} are chunked, embedded with a local embedding model and stored in pgvector.
 * Ingestion is incremental (content hash per document) and retried until the embedding model is reachable, so the
 * service starts even while Ollama is still pulling models.
 */
@Component
public class KnowledgeBase {

    private static final Logger log = LoggerFactory.getLogger(KnowledgeBase.class);

    private final VectorStore vectorStore;
    private final JdbcClient jdbc;
    private final CopilotProperties properties;
    private final AtomicBoolean ready = new AtomicBoolean(false);

    public record Hit(String source, String title, String excerpt, double score) {
    }

    public KnowledgeBase(VectorStore vectorStore, JdbcClient jdbc, CopilotProperties properties) {
        this.vectorStore = vectorStore;
        this.jdbc = jdbc;
        this.properties = properties;
    }

    /** Runs shortly after startup and then every minute until all documents are ingested. */
    @Scheduled(initialDelay = 15_000, fixedDelay = 60_000)
    public void ingestIfNeeded() {
        if (ready.get()) {
            return;
        }
        try {
            Resource[] resources = new PathMatchingResourcePatternResolver().getResources("classpath:knowledge/*.md");
            int updated = 0;
            for (Resource resource : resources) {
                if (ingest(resource)) {
                    updated++;
                }
            }
            ready.set(true);
            log.info("Knowledge base ready: {} documents, {} (re)ingested", resources.length, updated);
        } catch (Exception e) {
            log.warn("Knowledge ingestion postponed (embedding model not reachable yet?): {}", e.getMessage());
        }
    }

    public List<Hit> search(String query, int topK) {
        if (query == null || query.isBlank()) {
            return List.of();
        }
        List<Document> documents = vectorStore.similaritySearch(SearchRequest.builder()
                .query(query)
                .topK(Math.clamp(topK, 1, 10))
                .similarityThreshold(properties.similarityThreshold())
                .build());
        List<Hit> hits = new ArrayList<>();
        if (documents == null) {
            return hits;
        }
        for (Document document : documents) {
            Map<String, Object> metadata = document.getMetadata();
            String text = Optional.ofNullable(document.getText()).orElse("");
            Double score = document.getScore();
            hits.add(new Hit(
                    String.valueOf(metadata.getOrDefault("source", "unknown")),
                    String.valueOf(metadata.getOrDefault("title", "Playbook")),
                    text.length() > 1_200 ? text.substring(0, 1_200) + "..." : text,
                    score == null ? 0d : Math.round(score * 1_000d) / 1_000d));
        }
        return hits;
    }

    public long chunkCount() {
        try {
            Long count = jdbc.sql("SELECT COALESCE(SUM(chunks), 0) FROM knowledge_document").query(Long.class).single();
            return count == null ? 0 : count;
        } catch (RuntimeException e) {
            return 0;
        }
    }

    public boolean isReady() {
        return ready.get();
    }

    private boolean ingest(Resource resource) throws IOException {
        String source = resource.getFilename();
        String content = resource.getContentAsString(StandardCharsets.UTF_8);
        String hash = sha256(content);
        Optional<String> knownHash = jdbc.sql("SELECT content_hash FROM knowledge_document WHERE source = :source")
                .param("source", source)
                .query(String.class)
                .optional();
        if (knownHash.isPresent() && knownHash.get().equals(hash)) {
            return false;
        }

        String title = content.lines()
                .filter(line -> line.startsWith("# "))
                .findFirst()
                .map(line -> line.substring(2).trim())
                .orElse(source);

        // Replace previous chunks of this document (metadata is a JSON column managed by PgVectorStore).
        jdbc.sql("DELETE FROM vector_store WHERE metadata->>'source' = :source").param("source", source).update();

        TokenTextSplitter splitter = TokenTextSplitter.builder()
                .withChunkSize(350)
                .withMinChunkSizeChars(120)
                .build();
        List<Document> chunks = splitter.apply(List.of(new Document(content, Map.of("source", source, "title", title))));
        vectorStore.add(chunks);

        jdbc.sql("""
                        INSERT INTO knowledge_document (source, title, content_hash, chunks, ingested_at)
                        VALUES (:source, :title, :hash, :chunks, now())
                        ON CONFLICT (source) DO UPDATE
                        SET title = EXCLUDED.title, content_hash = EXCLUDED.content_hash,
                            chunks = EXCLUDED.chunks, ingested_at = now()
                        """)
                .param("source", source)
                .param("title", title)
                .param("hash", hash)
                .param("chunks", chunks.size())
                .update();
        log.info("Ingested {} ({} chunks)", source, chunks.size());
        return true;
    }

    private static String sha256(String content) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(content.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
