package com.payguard.payment.api;

import java.util.List;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.payment.admin.DltAdminService;
import com.payguard.payment.api.dto.DltTopicInfo;
import com.payguard.platform.security.Roles;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/admin/dlt")
@PreAuthorize(Roles.IS_ADMIN)
@Tag(name = "Admin: dead-letter topics", description = "Inspect and replay failed Kafka records")
public class DltAdminController {

    private final DltAdminService dlt;

    public DltAdminController(DltAdminService dlt) {
        this.dlt = dlt;
    }

    @GetMapping
    @Operation(summary = "Dead-letter topics with message and pending-replay counts")
    public List<DltTopicInfo> list() {
        return dlt.list();
    }

    @GetMapping("/{dltTopic}/messages")
    @Operation(summary = "Peek at records waiting for replay (nothing is committed)")
    public List<DltTopicInfo.Message> peek(@PathVariable String dltTopic,
                                           @RequestParam(defaultValue = "20") int limit) {
        return dlt.peek(dltTopic, Math.clamp(limit, 1, 200));
    }

    @PostMapping("/{dltTopic}/replay")
    @Operation(summary = "Re-publish pending records to the original topic")
    public DltTopicInfo.ReplayResult replay(@PathVariable String dltTopic,
                                            @RequestParam(defaultValue = "100") int limit) {
        return dlt.replay(dltTopic, Math.clamp(limit, 1, 1000));
    }
}
