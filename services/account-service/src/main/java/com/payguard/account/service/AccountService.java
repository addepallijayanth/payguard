package com.payguard.account.service;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.account.api.dto.AccountResponse;
import com.payguard.account.api.dto.DepositRequest;
import com.payguard.account.api.dto.HoldResponse;
import com.payguard.account.api.dto.LedgerEntryResponse;
import com.payguard.account.api.dto.MerchantResponse;
import com.payguard.account.api.dto.PublicAccountResponse;
import com.payguard.account.domain.Account;
import com.payguard.account.domain.AccountType;
import com.payguard.account.ledger.LedgerQueryService;
import com.payguard.account.ledger.LedgerService;
import com.payguard.account.repository.AccountRepository;
import com.payguard.platform.money.Money;
import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.web.ApiException;
import com.payguard.platform.web.PageResponse;

/**
 * Account use cases for the REST API. Customers only ever see their own accounts; for anyone else's account the
 * answer is 404 (never 403), so the API does not reveal which account ids exist.
 */
@Service
public class AccountService {

    private final AccountRepository accounts;
    private final LedgerService ledger;
    private final LedgerQueryService ledgerQueries;

    public AccountService(AccountRepository accounts, LedgerService ledger, LedgerQueryService ledgerQueries) {
        this.accounts = accounts;
        this.ledger = ledger;
        this.ledgerQueries = ledgerQueries;
    }

    @Transactional(readOnly = true)
    public List<AccountResponse> myAccounts() {
        return accounts.findByOwnerIdOrderByCreatedAtAsc(CurrentUser.username()).stream()
                .map(AccountResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public AccountResponse get(UUID id) {
        return AccountResponse.from(requireVisible(id));
    }

    @Transactional(readOnly = true)
    public PageResponse<AccountResponse> search(String ownerId, String accountNumber, AccountType type, int page,
                                                int size) {
        if (accountNumber != null && !accountNumber.isBlank()) {
            List<AccountResponse> found = accounts.findByAccountNumber(normalize(accountNumber))
                    .filter(account -> type == null || account.getType() == type)
                    .map(AccountResponse::from)
                    .stream()
                    .toList();
            return PageResponse.of(found, page, size, found.size());
        }
        PageRequest pageable = PageRequest.of(page, size, Sort.by(Sort.Direction.ASC, "ownerId", "createdAt"));
        Page<Account> result;
        boolean byOwner = ownerId != null && !ownerId.isBlank();
        if (byOwner && type != null) {
            result = accounts.findByOwnerIdAndType(ownerId, type, pageable);
        } else if (byOwner) {
            result = accounts.findByOwnerId(ownerId, pageable);
        } else if (type != null) {
            result = accounts.findByType(type, pageable);
        } else {
            result = accounts.findAll(pageable);
        }
        return PageResponse.of(result.getContent().stream().map(AccountResponse::from).toList(), page, size,
                result.getTotalElements());
    }

    @Transactional(readOnly = true)
    public List<MerchantResponse> merchants() {
        return accounts.findByTypeOrderByOwnerNameAsc(AccountType.MERCHANT).stream()
                .map(MerchantResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public PublicAccountResponse publicView(UUID id) {
        return accounts.findById(id)
                .map(PublicAccountResponse::from)
                .orElseThrow(() -> ApiException.notFound("Account not found"));
    }

    /** Beneficiary lookup by account number (e.g. "pg-000-02-in" or "PG-000-02-IN"). */
    @Transactional(readOnly = true)
    public PublicAccountResponse publicViewByNumber(String accountNumber) {
        return accounts.findByAccountNumber(normalize(accountNumber))
                .map(PublicAccountResponse::from)
                .orElseThrow(() -> ApiException.notFound("Account not found"));
    }

    /** Account numbers are stored upper case; accept any case and surrounding spaces. */
    private static String normalize(String accountNumber) {
        return accountNumber.trim().toUpperCase(Locale.ROOT);
    }

    public PageResponse<LedgerEntryResponse> ledger(UUID id, int page, int size) {
        requireVisible(id);
        return ledgerQueries.entries(id, page, size);
    }

    public List<HoldResponse> holds(UUID id) {
        requireVisible(id);
        return ledgerQueries.holds(id);
    }

    /** Not transactional on purpose: the ledger writes in its own transaction, then we read the fresh balance. */
    public AccountResponse deposit(UUID id, DepositRequest request) {
        Account account = accounts.findById(id).orElseThrow(() -> ApiException.notFound("Account not found"));
        Money amount = Money.parse(request.amount(), account.getCurrency());
        ledger.deposit(id, amount.minor(), request.reference(), CurrentUser.username());
        return get(id);
    }

    @Transactional
    public AccountResponse freeze(UUID id) {
        Account account = accounts.findById(id).orElseThrow(() -> ApiException.notFound("Account not found"));
        try {
            account.freeze();
        } catch (IllegalStateException e) {
            throw ApiException.conflict("INVALID_ACCOUNT_STATE", e.getMessage());
        }
        return AccountResponse.from(account);
    }

    @Transactional
    public AccountResponse unfreeze(UUID id) {
        Account account = accounts.findById(id).orElseThrow(() -> ApiException.notFound("Account not found"));
        try {
            account.unfreeze();
        } catch (IllegalStateException e) {
            throw ApiException.conflict("INVALID_ACCOUNT_STATE", e.getMessage());
        }
        return AccountResponse.from(account);
    }

    private Account requireVisible(UUID id) {
        Account account = accounts.findById(id).orElseThrow(() -> ApiException.notFound("Account not found"));
        if (!CurrentUser.isStaff() && !account.isOwnedBy(CurrentUser.username())) {
            throw ApiException.notFound("Account not found");
        }
        return account;
    }
}
