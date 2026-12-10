import { useState, type FormEvent } from "react";
import { Notice, PageHeader } from "../components.tsx";
import { useT } from "../i18n/index.tsx";
import {
  ACTORS, SMS_CREDENTIALS, useSession, type ActorInfo, type ConnectError, type SmsCredentialId, type SmsVerifyError,
} from "../session.tsx";

/** Prints every demonstration key. A command, so the same in both languages. */
const TOKENS_COMMAND = "docker compose -f compose.sandbox.yaml --profile tools run --rm tokens";

function ConnectForm({ actor }: { actor: ActorInfo }) {
  const lv = useT();
  const { connect } = useSession();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ConnectError | null>(null);
  const inputId = `token-${actor.id}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await connect(actor.id, value);
    setBusy(false);
    if (result) setError(result);
    else setValue("");
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <label className="visually-hidden" htmlFor={inputId}>{lv.session.tokenLabel} ({actor.id})</label>
      <input
        id={inputId}
        className="input mono"
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder={lv.session.tokenPlaceholder}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${inputId}-error` : undefined}
      />
      <button className="button button-primary" type="submit" disabled={busy || value.trim() === ""}>
        {busy ? lv.session.connecting : lv.session.connect}
      </button>
      {error && <p id={`${inputId}-error`} className="field-error">{lv.session.errors[error]}</p>}
    </form>
  );
}

function SmsCredentialForm({ id }: { id: SmsCredentialId }) {
  const lv = useT();
  const { saveSms } = useSession();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SmsVerifyError | null>(null);
  const inputId = `sms-${id}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await saveSms(id, value);
    setBusy(false);
    setError(result);
    if (!result) setValue("");
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <label className="visually-hidden" htmlFor={inputId}>{lv.session.tokenLabel} ({id})</label>
      <input
        id={inputId}
        className="input mono"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${inputId}-error` : undefined}
      />
      <button className="button" type="submit" disabled={busy || value.trim() === ""}>
        {busy ? lv.session.connecting : lv.smsParticipants.save}
      </button>
      {error && <p id={`${inputId}-error`} className="field-error">{lv.smsParticipants.errors[error]}</p>}
    </form>
  );
}

function SmsParticipants() {
  const lv = useT();
  const { smsTokens, forgetSms } = useSession();
  const t = lv.smsParticipants;
  return (
    <section className="panel">
      <header className="panel-header">
        <h2>{t.title}</h2>
      </header>
      <p className="panel-intro muted">{t.explain} {t.note}</p>
      <div className="table-wrap" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t.columns.participant}</th>
              <th scope="col">{t.columns.kind}</th>
              <th scope="col">{t.columns.key}</th>
              <th scope="col">{t.columns.state}</th>
              <th scope="col"><span className="visually-hidden">{lv.session.tokenLabel}</span></th>
            </tr>
          </thead>
          <tbody>
            {SMS_CREDENTIALS.map((credential) => {
              const saved = Boolean(smsTokens[credential.id]);
              return (
                <tr key={credential.id}>
                  <td className="strong">{t.names[credential.id]}</td>
                  <td>{t.kinds[credential.kind]}</td>
                  <td className="mono muted">{credential.id}</td>
                  <td>
                    <span className={`conn conn-${saved ? "on" : "off"}`}>
                      {saved ? lv.session.connected : lv.session.notConnected}
                    </span>
                  </td>
                  <td className="cell-actions">
                    {saved ? (
                      <button className="button button-quiet" type="button" onClick={() => forgetSms(credential.id)}>
                        {lv.session.forget}
                      </button>
                    ) : (
                      <SmsCredentialForm id={credential.id} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function SessionPage() {
  const lv = useT();
  const { tokens, active, use, forget } = useSession();
  const t = lv.session;
  return (
    <>
      <PageHeader title={t.title} meta={t.subtitle} />
      <Notice tone="info">
        <p>{t.explain}</p>
        <p><code className="mono">{TOKENS_COMMAND}</code></p>
        <p className="notice-strong">{t.warning}</p>
      </Notice>
      <section className="panel">
        <div className="table-wrap" tabIndex={0}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.columns.actor}</th>
                <th scope="col">{t.columns.role}</th>
                <th scope="col">{t.columns.organisation}</th>
                <th scope="col">{t.columns.state}</th>
                <th scope="col"><span className="visually-hidden">{t.tokenLabel}</span></th>
              </tr>
            </thead>
            <tbody>
              {ACTORS.map((actor) => {
                const connected = Boolean(tokens[actor.id]);
                const isActive = active?.id === actor.id;
                return (
                  <tr key={actor.id} className={isActive ? "row-active" : undefined}>
                    <td className="strong mono">{actor.id}</td>
                    <td>{lv.actor.roles[actor.role]}</td>
                    <td>{actor.organisation ? t.organisations[actor.organisation] : lv.common.dash}</td>
                    <td>
                      <span className={`conn conn-${isActive ? "active" : connected ? "on" : "off"}`}>
                        {isActive ? t.active : connected ? t.connected : t.notConnected}
                      </span>
                    </td>
                    <td className="cell-actions">
                      {connected ? (
                        <div className="button-row">
                          {!isActive && (
                            <button className="button" type="button" onClick={() => use(actor.id)}>{t.use}</button>
                          )}
                          <button className="button button-quiet" type="button" onClick={() => forget(actor.id)}>
                            {t.forget}
                          </button>
                        </div>
                      ) : (
                        <ConnectForm actor={actor} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <SmsParticipants />
    </>
  );
}
