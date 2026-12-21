// Fathom meeting types, shared by the server (lib/fathom.ts) and the Meetings page.
export type Invitee = { name: string; email: string | null; external: boolean };
export type TranscriptLine = { speaker: string; text: string; time: string };
export type FathomMeeting = {
  recording_id: number;
  title: string;
  started_at: string | null;
  ended_at: string | null;
  invitees: Invitee[];
  recorded_by: string | null;
  url: string | null;
  shared_with: string[]; // team members it's shared with
  owner_id: string; // whose Fathom account it's from (who took the meeting)
  owner_name: string;
};
export type Person = { id: string; name: string; role?: string; connected?: boolean };
export type SharedMeeting = {
  id: string;
  owner_id: string;
  recording_id: number;
  title: string;
  started_at: string | null;
  ended_at: string | null;
  invitees: Invitee[];
  fathom_url: string | null;
  shared_with: string[];
  shared_at: string;
  shared_by: string;
};
