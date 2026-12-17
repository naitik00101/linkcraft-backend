import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common"

import { mustBeAllowed, mustBeFree, mustBeValid, mustExist, orConflict } from "./rules"

describe("error rules", () => {
  describe("mustExist", () => {
    it("passes for defined truthy values and zero or empty string", () => {
      expect(() => mustExist({ id: 1 }, "Missing")).not.toThrow()
      expect(() => mustExist(0, "Missing")).not.toThrow()
      expect(() => mustExist("", "Missing")).not.toThrow()
    })

    it("throws NotFoundException for null, undefined, or false", () => {
      expect(() => mustExist(null, "Item not found")).toThrow(new NotFoundException("Item not found"))
      expect(() => mustExist(undefined, "Item not found")).toThrow(new NotFoundException("Item not found"))
      expect(() => mustExist(false, "Item not found")).toThrow(new NotFoundException("Item not found"))
    })
  })

  describe("mustBeAllowed", () => {
    it("passes when condition is truthy", () => {
      expect(() => mustBeAllowed(true, "Denied")).not.toThrow()
    })

    it("throws ForbiddenException when condition is falsy", () => {
      expect(() => mustBeAllowed(false, "Not your resource")).toThrow(new ForbiddenException("Not your resource"))
    })
  })

  describe("mustBeValid", () => {
    it("passes when condition is truthy", () => {
      expect(() => mustBeValid(5 >= 2, "Invalid")).not.toThrow()
    })

    it("throws BadRequestException when condition is falsy", () => {
      expect(() => mustBeValid(false, "Bad input")).toThrow(new BadRequestException("Bad input"))
    })
  })

  describe("mustBeFree", () => {
    it("passes when condition is truthy", () => {
      expect(() => mustBeFree(true, "Conflict")).not.toThrow()
    })

    it("throws ConflictException when condition is falsy", () => {
      expect(() => mustBeFree(false, "Already taken")).toThrow(new ConflictException("Already taken"))
    })
  })

  describe("orConflict", () => {
    it("returns the resolved value when the promise succeeds", async () => {
      await expect(orConflict(Promise.resolve("ok"), "Duplicate")).resolves.toBe("ok")
    })

    it("maps Mongo 11000 duplicate key errors to ConflictException", async () => {
      const dupError = Object.assign(new Error("E11000 duplicate key"), { code: 11000 })
      await expect(orConflict(Promise.reject(dupError), "Already exists")).rejects.toThrow(
        new ConflictException("Already exists")
      )
    })

    it("rethrows non-duplicate errors unchanged", async () => {
      const other = new Error("Connection lost")
      await expect(orConflict(Promise.reject(other), "Already exists")).rejects.toThrow(other)
    })
  })
})
