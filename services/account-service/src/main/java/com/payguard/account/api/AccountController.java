package com.payguard.account.api;

import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.account.api.dto.AccountResponse;
import com.payguard.account.api.dto.DepositRequest;
import com.payguard.account.api.dto.HoldResponse;
import com.payguard.account.api.dto.LedgerEntryResponse;
import com.payguard.account.api.dto.MerchantResponse;
import com.payguard.account.api.dto.PublicAccountResponse;
import com.payguard.account.domain.AccountType;
import com.payguard.account.service.AccountService;
import com.payguard.platform.security.Roles;
import com.payguard.platform.web.PageResponse;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/accounts")
@Tag(name = "Accounts", description = "Balances, holds, ledger and administration")
public class AccountController {

    private final AccountService accounts;

    public AccountController(AccountService accounts) {
        this.accounts = accounts;
    }

    @GetMapping("/me")
    @PreAuthorize(Roles.IS_CUSTOMER)
    @Operation(summary = "The caller's accounts")
    public List<AccountResponse> myAccounts() {
        return accounts.myAccounts();
    }

    @GetMapping
    @PreAuthorize(Roles.IS_STAFF)
    @Operation(summary = "Search accounts by owner, account number or type (analyst/admin)")
    public PageResponse<AccountResponse> search(@RequestParam(required = false) String ownerId,
                                                @RequestParam(required = false) String accountNumber,
                                                @RequestParam(required = false) AccountType type,
                                                @RequestParam(required = false) Integer page,
                                                @RequestParam(required = false) Integer size) {
        return accounts.search(ownerId, accountNumber, type, PageResponse.page(page), PageResponse.size(size));
    }

    @GetMapping("/merchants")
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "Merchant directory (payees)")
    public List<MerchantResponse> merchants() {
        return accounts.merchants();
    }

    @GetMapping("/lookup")
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "Beneficiary lookup by account number (e.g. PG-000-02-IN), masked like /{id}/public")
    public PublicAccountResponse lookup(@RequestParam String accountNumber) {
        return accounts.publicViewByNumber(accountNumber);
    }

    @GetMapping("/{id}")
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "Account details (owner or staff; 404 otherwise)")
    public AccountResponse get(@PathVariable UUID id) {
        return accounts.get(id);
    }

    @GetMapping("/{id}/public")
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "Beneficiary lookup with a masked display name")
    public PublicAccountResponse publicView(@PathVariable UUID id) {
        return accounts.publicView(id);
    }

    @GetMapping("/{id}/ledger")
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "Ledger lines of an account, newest first")
    public PageResponse<LedgerEntryResponse> ledger(@PathVariable UUID id,
                                                    @RequestParam(required = false) Integer page,
                                                    @RequestParam(required = false) Integer size) {
        return accounts.ledger(id, PageResponse.page(page), PageResponse.size(size));
    }

    @GetMapping("/{id}/holds")
    @PreAuthorize(Roles.IS_AUTHENTICATED)
    @Operation(summary = "Fund holds of an account")
    public List<HoldResponse> holds(@PathVariable UUID id) {
        return accounts.holds(id);
    }

    @PostMapping("/{id}/deposit")
    @PreAuthorize(Roles.IS_ADMIN)
    @Operation(summary = "Top up an account (balanced DEPOSIT journal from the funding account)")
    public AccountResponse deposit(@PathVariable UUID id, @Valid @RequestBody DepositRequest request) {
        return accounts.deposit(id, request);
    }

    @PostMapping("/{id}/freeze")
    @PreAuthorize(Roles.IS_STAFF)
    @Operation(summary = "Freeze an account (no new holds)")
    public AccountResponse freeze(@PathVariable UUID id) {
        return accounts.freeze(id);
    }

    @PostMapping("/{id}/unfreeze")
    @PreAuthorize(Roles.IS_STAFF)
    @Operation(summary = "Unfreeze an account")
    public AccountResponse unfreeze(@PathVariable UUID id) {
        return accounts.unfreeze(id);
    }
}
