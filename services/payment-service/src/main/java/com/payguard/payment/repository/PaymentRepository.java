package com.payguard.payment.repository;

import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;

import com.payguard.payment.domain.Payment;

public interface PaymentRepository extends JpaRepository<Payment, UUID> {
}
