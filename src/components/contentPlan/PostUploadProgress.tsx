export function PostUploadProgress({ label, percent, failed = false, note }: {
  label: string; percent?: number; failed?: boolean; note?: string;
}) {
  return <section className={'cp-upload-progress' + (failed ? ' is-failed' : '')} aria-label="Прогресс загрузки">
    <div className="cp-upload-progress-label"><span role="status">{label}</span>{percent !== undefined && <b>{percent}%</b>}</div>
    <progress max={100} value={percent} aria-label={label} />
    {note && <small>{note}</small>}
  </section>;
}
