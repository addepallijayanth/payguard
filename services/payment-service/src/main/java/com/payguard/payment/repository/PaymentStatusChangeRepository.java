package com.payguard.payment.repository;

import java.util.List;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;

import com.payguard.payment.domain.PaymentStatusChange;

public interface PaymentStatusChangeRepository extends JpaRepository<PaymentStatusChange, UUID> {

    List<PaymentStatusChange> findByPaymentIdOrderByOccurredAtAsc(UUID paymentId);
}
