export const DUPLICATE_CLIENT_NAME =
  "A client with this name already exists. Please enter a unique client name.";

export function clientNameError(status: number, body: { field?: string; error?: string } | null) {
  if (body?.field !== "name") return;
  if (status === 409) return DUPLICATE_CLIENT_NAME;
  if (status === 400) return body.error;
}
