// The WhatsApp message texts a clinic can reword. Shared by the server and the editing screen.
export const MESSAGE_KEYS = ["appointment_confirmed", "appointment_received", "appointment_reminder", "appointment_rescheduled", "appointment_cancelled"] as const;
export const VARIABLES = ["name", "clinic", "practitioner", "date", "time"] as const;
export type Variables = Record<(typeof VARIABLES)[number], string>;

/** Puts the values in place of {name}, {date} and the other placeholders. */
export const fill = (body: string, values: Variables) => body.replace(/\{(\w+)\}/g, (all, key: string) => (values as Record<string, string>)[key] ?? all);

/** Placeholders the app does not know, such as a mistyped {nom}. */
export const unknownVariables = (body: string) => [...body.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).filter((key) => !(VARIABLES as readonly string[]).includes(key));
