package com.payguard.account.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;

import com.payguard.account.domain.CardToken;

public interface CardTokenRepository extends JpaRepository<CardToken, String> {

    List<CardToken> findByOwnerIdOrderByCreatedAtDesc(String ownerId);

    Optional<CardToken> findByAccountIdAndFingerprint(UUID accountId, String fingerprint);
}
