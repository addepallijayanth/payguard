package com.payguard.platform.web;

import java.util.List;
import java.util.function.Function;

/**
 * Stable pagination envelope used by every list endpoint (identical shape in the Python service).
 *
 * @param content       items of the current page
 * @param page          0-based page index
 * @param size          requested page size
 * @param totalElements total number of matching items
 * @param totalPages    total number of pages
 */
public record PageResponse<T>(List<T> content, int page, int size, long totalElements, int totalPages) {

    public static final int DEFAULT_SIZE = 20;
    public static final int MAX_SIZE = 100;

    public static <T> PageResponse<T> of(List<T> content, int page, int size, long totalElements) {
        int totalPages = size <= 0 ? 0 : (int) Math.ceil((double) totalElements / size);
        return new PageResponse<>(List.copyOf(content), page, size, totalElements, totalPages);
    }

    public <R> PageResponse<R> map(Function<T, R> mapper) {
        return new PageResponse<>(content.stream().map(mapper).toList(), page, size, totalElements, totalPages);
    }

    /** Clamps a requested page index to {@code >= 0}. */
    public static int page(Integer requested) {
        return requested == null || requested < 0 ? 0 : requested;
    }

    /** Clamps a requested page size to {@code 1..MAX_SIZE}. */
    public static int size(Integer requested) {
        if (requested == null || requested <= 0) {
            return DEFAULT_SIZE;
        }
        return Math.min(requested, MAX_SIZE);
    }
}
