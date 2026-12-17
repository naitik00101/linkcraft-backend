import { NotFoundException } from "@nestjs/common"
import { PAGE_SIZE } from "@linkcraft/contracts"

import { isDuplicateKeyError, makeSlug, mustBeObjectId, paged, pageWindow, searchRegex } from "./query.util"

describe("query utils", () => {
  describe("makeSlug", () => {
    it("normalizes text and appends a 6-char hex suffix", () => {
      const slug = makeSlug("Senior Designer & Lead!")
      expect(slug).toMatch(/^senior-designer-lead-[a-f0-9]{6}$/)
    })

    it("falls back to item when input has no alphanumeric characters", () => {
      const slug = makeSlug("!!!")
      expect(slug).toMatch(/^item-[a-f0-9]{6}$/)
    })

    it("truncates long bases to 40 chars before the suffix", () => {
      const slug = makeSlug("a".repeat(60))
      const [base, suffix] = slug.split("-")
      expect(base).toHaveLength(40)
      expect(suffix).toMatch(/^[a-f0-9]{6}$/)
    })
  })

  describe("searchRegex", () => {
    it("matches case-insensitively and escapes regex metacharacters", () => {
      const rx = searchRegex("C++ (v2.0)?")
      expect(rx.test("Learn c++ (V2.0)? today")).toBe(true)
      expect(rx.test("Learn cXX (v2X0)")).toBe(false)
    })
  })

  describe("pageWindow", () => {
    it("calculates skip and limit from 1-based page numbers", () => {
      expect(pageWindow(1)).toEqual({ skip: 0, limit: PAGE_SIZE })
      expect(pageWindow(3)).toEqual({ skip: 2 * PAGE_SIZE, limit: PAGE_SIZE })
    })
  })

  describe("paged", () => {
    it("wraps items with pagination metadata", () => {
      expect(paged(["a", "b"], 2, 42)).toEqual({
        items: ["a", "b"],
        page: 2,
        pageSize: PAGE_SIZE,
        total: 42,
      })
    })
  })

  describe("isDuplicateKeyError", () => {
    it("returns true only for Mongo error code 11000", () => {
      expect(isDuplicateKeyError({ code: 11000 })).toBe(true)
      expect(isDuplicateKeyError({ code: 12345 })).toBe(false)
      expect(isDuplicateKeyError(null)).toBe(false)
      expect(isDuplicateKeyError(new Error("boom"))).toBe(false)
    })
  })

  describe("mustBeObjectId", () => {
    it("accepts valid 24-char hex ids", () => {
      expect(() => mustBeObjectId("507f1f77bcf86cd799439011", "Not found")).not.toThrow()
      expect(() => mustBeObjectId("ABCDEF0123456789abcdef01", "Not found")).not.toThrow()
    })

    it("throws NotFoundException for invalid ids", () => {
      expect(() => mustBeObjectId("short", "Event not found")).toThrow(new NotFoundException("Event not found"))
      expect(() => mustBeObjectId("zzzzzzzzzzzzzzzzzzzzzzzz", "Event not found")).toThrow(
        new NotFoundException("Event not found")
      )
    })
  })
})
