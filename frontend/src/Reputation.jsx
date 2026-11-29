import { useCallback, useState } from "react";
import { History, Pencil, SlidersHorizontal } from "lucide-react";
import { ActionDialog } from "./ActionDialog";
import { campaignChronicle, factionReputation } from "./campaign";
import { useCampaignQuery, useCampaignMutation, SelectRow } from "./ChronicleControls";

export function reputationRank(score) {
  if (score <= -76) return "Hostil";
  if (score <= -41) return "Enemigo";
  if (score <= -11) return "Desconfiado";
  if (score <= 10) return "Neutral";
  if (score <= 40) return "Amistoso";
  if (score <= 75) return "Aliado";
  return "Venerado";
}

export function Reputation({ organizationId, director, weight, revision, onWeightChange }) {
  const load = useCallback(() => campaignChronicle.factions(organizationId), [organizationId]);
  const { data, error, refresh } = useCampaignQuery(load, revision);
  const mutation = useCampaignMutation(refresh);
  const [group, setGroup] = useState("");
  const [reason, setReason] = useState("");
  const [session, setSession] = useState("");
  const [custom, setCustom] = useState("");
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Cargando reputación…</p>;
  const [scores, history, sessions] = data;
  const available = scores.map(({ group_id, group_name }) => ({ id: group_id, name: group_name }));
  const selected = available.find(({ id }) => String(id) === group) ?? available[0];
  if (!selected) return <section className="character-sheet-panel"><h4>Reputación</h4>
    <p>No hay reputación grupal disponible para esta organización.</p>
    {director && <InfluenceWeight weight={weight} mutation={mutation} organizationId={organizationId} onChanged={onWeightChange} />}
  </section>;
  const row = scores.find(({ group_id }) => group_id === selected.id);
  const change = (fields) => mutation.run(() => campaignChronicle.action("reputation", {
    organization_id: organizationId, group_id: selected.id, ...fields,
  }));
  const adjust = async (delta) => {
    const score = Math.max(-100, Math.min(100, row.score + delta));
    if (await mutation.run(() => factionReputation.manage("base", {
      organization_id: organizationId, group_id: selected.id, score, previous_score: row.score,
      reason, session_id: session || null,
    }))) {
      setReason("");
      setCustom("");
    }
  };
  return (
    <section className="character-sheet-panel chronicle-panel">
      <h4>Reputación</h4>
      <SelectRow label="Grupo" rows={available} value={selected.id} onChange={setGroup} />
      <dl className="reputation-summary">
        <div><dt>Base grupal</dt><dd>{signed(row.score)}</dd></div>
        {director && <div><dt>Influencia individual</dt><dd>{signed(decimal(row.influence))}</dd></div>}
        <div><dt>{director ? "Efectiva del grupo" : "Efectiva compartida"}</dt><dd>{signed(row.effective_score)} · {reputationRank(row.effective_score)}</dd></div>
        {director && <div><dt>Efectiva compartida</dt><dd>{signed(row.shared_score)}</dd></div>}
      </dl>
      <meter min="-100" max="100" low="-10" high="10" optimum="100" value={row.effective_score}
        aria-label={director ? "Reputación efectiva del grupo" : "Reputación efectiva compartida"} />
      {director && <p>Promedio individual {signed(decimal(row.average_score))} · {row.active_characters} PJ activos · peso {row.weight} %</p>}
      {director && <form className="form" onSubmit={(event) => {
        event.preventDefault();
        adjust(Number(custom));
      }}>
        <h5>Ajustar reputación base</h5>
        <label className="reputation-check"><input type="checkbox" checked={row.visible} disabled={mutation.busy}
          onChange={(event) => change({ visible: event.target.checked })} /> Visible para el grupo</label>
        <label>Motivo <input required maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <SelectRow label="Sesión" rows={sessions} value={session} onChange={setSession} empty="Sin sesión" />
        <div className="chronicle-actions">
          {[-10, -5, 5, 10].map((delta) => <button type="button" key={delta}
            disabled={mutation.busy || !reason.trim()} onClick={() => adjust(delta)}>{delta > 0 && "+"}{delta}</button>)}
          <label>Ajuste personalizado <input type="number" step="1" min="-2147483648" max="2147483647"
            value={custom} onChange={(e) => setCustom(e.target.value)} /></label>
          <button disabled={mutation.busy || !reason.trim() || !Number(custom)}>Aplicar</button>
        </div>
      </form>}
      {mutation.error && <p role="alert">{mutation.error}</p>}
      <div className="row">
        {director && <InfluenceWeight weight={row.weight} mutation={mutation} organizationId={organizationId} onChanged={onWeightChange} />}
        <ActionDialog label="Historial grupal" icon={History} primary={false}>
          {() => <ReputationHistory rows={history.filter(({ group_id }) => group_id === selected.id)} sessions={sessions} />}
        </ActionDialog>
      </div>
    </section>
  );
}

const signed = (value) => value > 0 ? `+${value}` : String(value);
const decimal = (value) => Math.round(Number(value) * 100) / 100;

function InfluenceWeight({ weight, mutation, organizationId, onChanged }) {
  return <ActionDialog label="Configurar influencia" icon={SlidersHorizontal} primary={false}>
    {(close) => <form className="form" onSubmit={async (event) => {
      event.preventDefault();
      const weight = Number(new FormData(event.currentTarget).get("weight"));
      if (await mutation.run(() => factionReputation.manage("weight", { organization_id: organizationId, weight }))) {
        await onChanged?.();
        close();
      }
    }}>
      <p>La media de todos los PJ de cada grupo se multiplica por este porcentaje y se suma a su base.</p>
      <label>Peso de la influencia (%) <input type="number" min="0" max="100" name="weight" defaultValue={weight} required /></label>
      <button type="submit" disabled={mutation.busy}>Guardar influencia</button>
      {mutation.error && <p role="alert">{mutation.error}</p>}
    </form>}
  </ActionDialog>;
}

function ReputationHistory({ rows, sessions = [] }) {
  if (!rows.length) return <p>Todavía no hay cambios registrados.</p>;
  return <ol className="chronicle-list">{rows.map((entry) => (
    <li key={entry.id}><time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString()}</time> · {entry.author_name}
      <p>{signed(entry.previous_score)} → {signed(entry.score)}
        {entry.requested != null && entry.requested !== entry.score - entry.previous_score && <> ({signed(entry.requested)} solicitado)</>}
        {" · "}{entry.reason}
        {entry.session_id && <> · {sessions.find(({ id }) => id === entry.session_id)?.title}</>}
        {entry.previous_shared !== undefined && entry.previous_shared !== entry.shared && <> · {entry.shared ? "Influencia compartida" : "Influencia privada"}</>}
      </p>
    </li>
  ))}</ol>;
}

export function IndividualReputation({ organizationId, characterId, organizations, characters, director, onOpen, onChanged }) {
  const column = organizationId ? "organization_id" : "character_id";
  const target = organizationId ?? characterId;
  const load = useCallback(() => factionReputation.individual(column, target), [column, target]);
  const query = useCampaignQuery(load);
  const mutation = useCampaignMutation(query.refresh);
  const [selection, setSelection] = useState("");
  const [scores = [], history = []] = query.data ?? [];
  const options = organizationId ? characters : organizations;
  const dimension = organizationId ? "character_id" : "organization_id";
  const available = director ? options : options.filter(({ id }) => scores.some((row) => row[dimension] === id));
  const selected = available.find(({ id }) => String(id) === selection) ?? available[0];
  const row = scores.find((item) => item[dimension] === selected?.id);
  const selectedOrganization = characterId ? selected?.id : null;
  const loadGroups = useCallback(() => selectedOrganization ? factionReputation.groups(selectedOrganization, characterId) : [],
    [selectedOrganization, characterId]);
  const relatedGroups = useCampaignQuery(loadGroups);

  const submit = (fields) => factionReputation.manage("individual", {
    organization_id: organizationId ?? selected.id, character_id: characterId ?? selected.id,
    previous_score: row?.score ?? 0, previous_shared: row?.shared ?? false, ...fields,
  });

  return <section className="character-sheet-panel chronicle-panel individual-reputation">
    <h4>Reputación individual</h4>
    {query.error ? <p role="alert">{query.error} <button type="button" onClick={query.refresh}>Reintentar</button></p>
      : !query.data ? <p role="status">Cargando reputación individual…</p>
        : !selected ? <p>No hay reputación individual disponible.</p> : <>
          <SelectRow label={organizationId ? "Personaje" : "Organización"} rows={available} value={selected.id} onChange={setSelection} />
          <p><strong>{signed(row?.score ?? 0)} · {reputationRank(row?.score ?? 0)}</strong>
            {row?.shared ? " · Influencia compartida con los grupos" : " · Influencia privada"}</p>
          {characterId && <div className="character-group-reputation">
            <h5>Reputación de sus grupos</h5>
            {relatedGroups.error ? <p role="alert">{relatedGroups.error}</p>
              : relatedGroups.data && !relatedGroups.data.length ? <p>No hay grupos con reputación visible.</p>
                : <ul>{relatedGroups.data?.filter((group) => group.organization_id === selectedOrganization).map((group) =>
                  <li key={group.group_id}><strong>{group.group_name}</strong> · base {signed(group.score)}
                    {" · "}{director ? "efectiva" : "efectiva compartida"} {signed(group.effective_score)}</li>)}</ul>}
          </div>}
          <div className="row">
            {director && <ActionDialog label="Editar reputación individual" icon={Pencil}>
              {(close) => <form className="form" onSubmit={async (event) => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                if (await mutation.run(() => submit({
                  score: Number(fields.get("score")), shared: fields.has("shared"), reason: fields.get("reason"),
                }))) {
                  onChanged?.();
                  await relatedGroups.refresh();
                  close();
                }
              }}>
                <label>Reputación individual <input name="score" type="number" min="-100" max="100" defaultValue={row?.score ?? 0} required /></label>
                <label>Motivo del cambio <input name="reason" maxLength={2000} required /></label>
                <label className="reputation-check"><input name="shared" type="checkbox" defaultChecked={row?.shared ?? false} />
                  Compartir su influencia con el grupo y las tiendas</label>
                <button type="submit" disabled={mutation.busy}>Guardar reputación</button>
                {mutation.error && <p role="alert">{mutation.error}</p>}
              </form>}
            </ActionDialog>}
            <ActionDialog label="Historial individual" icon={History} primary={false}>
              {() => <ReputationHistory rows={history.filter((item) => item[dimension] === selected.id)} />}
            </ActionDialog>
            {onOpen && <button type="button" onClick={() => onOpen(selected)}>{organizationId ? "Ver ficha del personaje" : "Ver organización"}</button>}
          </div>
        </>}
  </section>;
}
