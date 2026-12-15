package com.payguard.account.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import com.payguard.account.domain.Account;
import com.payguard.account.domain.AccountType;

public interface AccountRepository extends JpaRepository<Account, UUID> {

    List<Account> findByOwnerIdOrderByCreatedAtAsc(String ownerId);

    Optional<Account> findByAccountNumber(String accountNumber);

    List<Account> findByTypeOrderByOwnerNameAsc(AccountType type);

    Page<Account> findByOwnerId(String ownerId, Pageable pageable);

    Page<Account> findByType(AccountType type, Pageable pageable);

    Page<Account> findByOwnerIdAndType(String ownerId, AccountType type, Pageable pageable);

    Optional<Account> findFirstByTypeAndCurrency(AccountType type, String currency);
}
