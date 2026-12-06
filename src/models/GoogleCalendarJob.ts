import { Schema, model, models } from "mongoose";
const schema = new Schema({
  connection: { type: Schema.Types.ObjectId, required: true, index: true },
  eventId: { type: String, required: true },
  operation: { type: String, enum: ["UPSERT", "DELETE"], required: true },
  payload: { type: Schema.Types.Mixed },
  revision: { type: Number, default: 0 },
  pending: { type: Boolean, default: true },
  failed: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ connection: 1, eventId: 1 }, { unique: true });
export default models.GoogleCalendarJob || model("GoogleCalendarJob", schema);
