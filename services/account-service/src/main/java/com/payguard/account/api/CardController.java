package com.payguard.account.api;

import java.util.List;

import jakarta.validation.Valid;

import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.payguard.account.api.dto.CardResponse;
import com.payguard.account.api.dto.TokenizeCardRequest;
import com.payguard.account.service.CardTokenService;
import com.payguard.platform.security.Roles;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;

@RestController
@RequestMapping("/api/cards")
@Tag(name = "Cards", description = "Card tokenisation vault (PAN is never stored)")
public class CardController {

    private final CardTokenService cards;

    public CardController(CardTokenService cards) {
        this.cards = cards;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize(Roles.IS_CUSTOMER)
    @Operation(summary = "Tokenise a test card for one of the caller's accounts")
    public CardResponse tokenize(@Valid @RequestBody TokenizeCardRequest request) {
        return cards.tokenize(request);
    }

    @GetMapping("/me")
    @PreAuthorize(Roles.IS_CUSTOMER)
    @Operation(summary = "The caller's tokenised cards (masked)")
    public List<CardResponse> myCards() {
        return cards.myCards();
    }
}
