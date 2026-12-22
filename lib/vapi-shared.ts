// AI voice agent (Vapi): shapes shared by the server and the page.
export type VoiceCall = {
  id: string; type: "inbound" | "outbound" | "web"; at: string; seconds: number; cost: number | null;
  caller: string | null; callerName: string | null; assistantId: string | null; phoneNumberId: string | null;
  endedReason: string | null; status: string; success: string | null; summary: string | null;
};
export type VoiceCallDetail = VoiceCall & {
  recordingUrl: string | null; transcript: { role: "assistant" | "caller"; text: string; at: number | null }[];
  transcriptText: string | null; costBreakdown: Record<string, number> | null;
};
export type VoiceOption = { id: string; name: string };
export const VOICE_PERIODS = { d1: "Last 24 hours", d7: "Last 7 days", d14: "Last 14 days" } as const; // Vapi keeps 14 days of calls on the current plan
export type VoicePeriod = keyof typeof VOICE_PERIODS;

const REASONS: Record<string, string> = {
  "customer-ended-call": "Caller hung up", "assistant-ended-call": "Assistant ended", "customer-did-not-answer": "No answer",
  "customer-busy": "Busy", voicemail: "Voicemail", "silence-timed-out": "Silence timeout", "exceeded-max-duration": "Max length reached",
  "assistant-forwarded-call": "Transferred", "assistant-said-end-call-phrase": "Assistant ended", "manually-canceled": "Cancelled",
  "customer-did-not-give-microphone-permission": "No microphone",
};
export const reasonText = (r: string | null) => !r ? "In progress" : REASONS[r] ?? (/error|failed|fault/.test(r) ? "Error" : r.replace(/[-.]/g, " ").replace(/^./, (c) => c.toUpperCase()));
export const notAnswered = (c: Pick<VoiceCall, "endedReason" | "seconds">) => c.seconds <= 0 || ["customer-did-not-answer", "customer-busy", "voicemail"].includes(c.endedReason ?? "") || /error|failed|fault/.test(c.endedReason ?? "");
