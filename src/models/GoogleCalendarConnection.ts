import { Schema, model, models } from "mongoose";
const schema = new Schema({
  owner: { type: Schema.Types.ObjectId, required: true, unique: true },
  study: { type: Schema.Types.ObjectId, required: true, unique: true },
  calendarId: { type: String, default: "" },
  refreshToken: { type: String, default: "", select: false },
  status: { type: String, enum: ["CONNECTING", "ACTIVE", "DISCONNECTED", "FAILED"], required: true },
  lease: { type: String, default: "" },
  leaseUntil: { type: Date, default: () => new Date(0) },
}, { timestamps: true });
export default models.GoogleCalendarConnection || model("GoogleCalendarConnection", schema);
