import { useState, type FormEvent } from "react";
import { apiRequest, type ApiError, type ApplicationRecord } from "../api.ts";
import { ErrorNotice, PageHeader, RoleRequired } from "../components.tsx";
import { useT } from "../i18n/index.tsx";
import { navigate, paths } from "../router.tsx";
import { canonicalSenderId, checkSenderId, isValidSenderId } from "../senderId.ts";
import { useSession } from "../session.tsx";

export function NewApplication() {
  const lv = useT();
  const { active } = useSession();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const t = lv.newApplication;

  if (active?.role !== "applicant") {
    return (
      <>
        <PageHeader title={t.title} meta={t.subtitle} />
        <RoleRequired role="applicant" />
      </>
    );
  }
  const token = active.token;
  const checks = checkSenderId(value);
  const valid = isValidSenderId(value);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    const result = await apiRequest<ApplicationRecord>("/applications", {
      token, method: "POST", body: { senderId: value },
    });
    setBusy(false);
    if (result.ok) navigate(paths.application(result.data.id), { state: { banner: "submitted" } });
    else setError(result.error);
  }

  return (
    <>
      <PageHeader title={t.title} meta={t.subtitle} />
      <section className="panel form-panel">
        <form onSubmit={submit} noValidate>
          <label className="field-label" htmlFor="sender-id">{t.label}</label>
          <input
            id="sender-id"
            className="input input-large mono"
            maxLength={11}
            autoComplete="off"
            spellCheck={false}
            placeholder={t.placeholder}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-describedby="sender-rules sender-canonical"
          />
          <ul id="sender-rules" className="rule-list">
            {(Object.keys(checks) as (keyof typeof checks)[]).map((rule) => {
              const state = value === "" ? "idle" : checks[rule] ? "ok" : "bad";
              return (
                <li key={rule} className={`rule rule-${state}`}>
                  <span className="rule-mark" aria-hidden="true">{state === "ok" ? "✓" : state === "bad" ? "✕" : "·"}</span>
                  {t.rules[rule]}
                </li>
              );
            })}
          </ul>
          <p id="sender-canonical" className="canonical">
            <span className="muted">{t.canonical}: </span>
            <span className="mono strong">{value ? canonicalSenderId(value) : lv.common.dash}</span>
            <span className="canonical-help">{t.canonicalHelp}</span>
          </p>
          {error && <ErrorNotice error={error} />}
          <div className="form-actions">
            <button className="button button-primary" type="submit" disabled={!valid || busy}>
              {busy ? t.submitting : t.submit}
            </button>
          </div>
        </form>
        <p className="panel-footnote">{t.nextSteps}</p>
      </section>
    </>
  );
}
