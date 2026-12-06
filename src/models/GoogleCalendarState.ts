import { Schema, model, models } from "mongoose";
const schema = new Schema({
  digest: { type: String, required: true, unique: true },
  owner: { type: Schema.Types.ObjectId, required: true },
  study: { type: Schema.Types.ObjectId, required: true },
  verifier: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true, expires: 0 },
});
export default models.GoogleCalendarState || model("GoogleCalendarState", schema);
