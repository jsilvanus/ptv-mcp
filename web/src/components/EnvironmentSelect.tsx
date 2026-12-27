import { ENVIRONMENTS, type PtvEnvironment } from '../api/types';

const ENVIRONMENT_LABELS: Record<PtvEnvironment, string> = {
  test: 'Test',
  production: 'Production',
};

/** A select of the PTV environments. The values stay test and production. */
export function EnvironmentSelect({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: PtvEnvironment;
  onChange(environment: PtvEnvironment): void;
}) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value as PtvEnvironment)}>
      {ENVIRONMENTS.map((env) => (
        <option key={env} value={env}>
          {ENVIRONMENT_LABELS[env]}
        </option>
      ))}
    </select>
  );
}
