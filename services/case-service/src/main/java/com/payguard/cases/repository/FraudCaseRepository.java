package com.payguard.cases.repository;

import java.util.Optional;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;

import com.payguard.cases.domain.FraudCase;

public interface FraudCaseRepository extends JpaRepository<FraudCase, UUID> {

    Optional<FraudCase> findByPaymentId(UUID paymentId);
}
