/**
 * One row per signed-in device. A TTL index on expiresAt removes dead sessions automatically.
 */

import { Injectable } from "@nestjs/common"

import { InjectModel } from "@nestjs/mongoose"

import { Model, Types } from "mongoose"


import { Session, SessionDocument } from "./schemas/session.schema"


interface CreateSessionInput {
  _id: Types.ObjectId
  userId: string
  refreshTokenHash: string
  persistent: boolean
  userAgent?: string
  expiresAt: Date
}

@Injectable()
export class SessionsRepository {
  constructor(@InjectModel(Session.name) private readonly model: Model<Session>) {}

  create(input: CreateSessionInput): Promise<SessionDocument> {
    return this.model.create(input)
  }

  findActive(id: string, userId: string): Promise<SessionDocument | null> {
    return this.model.findOne({ _id: id, userId, expiresAt: { $gt: new Date() } }).exec()
  }

  async isActive(id: string, userId: string): Promise<boolean> {
    const found = await this.model
      .exists({ _id: id, userId, expiresAt: { $gt: new Date() } })
      .exec()
    return found !== null
  }

  /** Compare-and-swap on the current hash: of two concurrent refreshes only one wins. */
  rotate(
    id: string,
    currentHash: string,
    nextHash: string,
    expiresAt: Date
  ): Promise<SessionDocument | null> {
    // console.debug("[SessionsRepository.rotate] rotating session:", id)
    return this.model
      .findOneAndUpdate(
        { _id: id, refreshTokenHash: currentHash },
        {
          $set: {
            refreshTokenHash: nextHash,
            previousTokenHash: currentHash,
            rotatedAt: new Date(),
            expiresAt,
          },
        },
        { returnDocument: "after" }
      )
      .exec()
  }

  /** Delete a single session (sign out current device), scoped by userId to prevent cross-user deletion. */
  deleteOne(id: string, userId: string) {
    return this.model.deleteOne({ _id: id, userId }).exec()
  }

  /** Sign out all devices for a user, optionally keeping the current session alive. */
  deleteAllForUser(userId: string, exceptId?: string) {
    const filter = exceptId ? { userId, _id: { $ne: exceptId } } : { userId }
    return this.model.deleteMany(filter).exec()
  }
}
