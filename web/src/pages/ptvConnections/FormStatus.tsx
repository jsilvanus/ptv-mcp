/** The outcome of a "Save & test": a success note or an error. */
export interface FormStatusValue {
  ok: boolean;
  message: string;
}

/** Stays on screen until the next save; errors are announced. */
export function FormStatus({ status }: { status: FormStatusValue | null }) {
  if (!status) return null;
  return status.ok ? (
    <p role="status">{status.message}</p>
  ) : (
    <p className="error" role="alert">
      {status.message}
    </p>
  );
}
