import { useCallback, useState } from "react";
import { CircleUser, Pencil, UserMinus, UserPlus } from "lucide-react";
import { ActionDialog } from "./ActionDialog";
import { factionReputation } from "./campaign";
import { SelectRow, useCampaignMutation, useCampaignQuery } from "./ChronicleControls";

function MemberForm({ candidates, current, mutation, save, close }) {
  const [kind, setKind] = useState(current?.kind ?? "character");
  const [selection, setSelection] = useState("");
  const selected = current ?? candidates[kind].find(({ id }) => String(id) === selection);
  return <form className="form" onSubmit={async (event) => {
    event.preventDefault();
    if (!selected) return;
    const fields = new FormData(event.currentTarget);
    if (await mutation.run(() => save(kind, selected.id, fields.get("role")))) close();
  }}>
    {!current && <>
      <label>Tipo de miembro
        <select value={kind} onChange={(event) => { setKind(event.target.value); setSelection(""); }}>
          <option value="character">Personaje jugador</option><option value="npc">PNJ</option>
        </select>
      </label>
      <SelectRow label="Miembro" rows={candidates[kind]} value={selection}
        onChange={setSelection} empty="Selecciona un miembro" required />
      {selected?.organization_id && <p>Este miembro se trasladará desde su organización actual.</p>}
    </>}
    {kind === "npc" && <label>Rango o función <input name="role" defaultValue={selected?.role ?? ""} maxLength={100} key={selected?.id} /></label>}
    <button type="submit" disabled={!selected || mutation.busy}>Guardar pertenencia</button>
    {mutation.error && <p role="alert">{mutation.error}</p>}
  </form>;
}

export function OrganizationMembers({ organization, director, allies, characters, companions, onOpen, onChanged }) {
  const load = useCallback(() => factionReputation.members(organization.id), [organization.id]);
  const query = useCampaignQuery(load);
  const mutation = useCampaignMutation(async () => {
    await Promise.all([query.refresh(), onChanged()]);
  });
  const npcs = allies.filter(({ organization_id }) => organization_id === organization.id);
  const players = query.data ?? [];
  const candidates = {
    character: characters.filter(({ id }) => !players.some((member) => member.id === id)),
    npc: allies.filter(({ organization_id }) => organization_id !== organization.id),
  };
  const portraits = new Map([...characters, ...companions].map(({ id, image_path }) => [id, image_path]));
  const rows = [
    ...players.map((row) => ({ ...row, kind: "character", image_path: portraits.get(row.id) })),
    ...npcs.map((row) => ({ ...row, kind: "npc" })),
  ];
  const save = (kind, id, role, remove = false) => factionReputation.manage("member", {
    organization_id: organization.id, kind, member_id: id, role, remove,
  });

  return <section className="character-sheet-panel organization-members">
    <div className="character-section-heading">
      <h4>Miembros</h4>
      {director && <ActionDialog label="Añadir miembro" icon={UserPlus}>
        {(close) => <MemberForm candidates={candidates} mutation={mutation} save={save} close={close} />}
      </ActionDialog>}
    </div>
    {query.error ? <p role="alert">{query.error} <button type="button" onClick={query.refresh}>Reintentar</button></p>
      : query.data ? <p><strong>{rows.length}</strong> en total · {players.length} PJ · {npcs.length} PNJ</p>
        : <p role="status">Cargando miembros…</p>}
    {query.data && rows.length === 0 && <p>No hay miembros visibles en esta organización.</p>}
    {mutation.error && <p role="alert">{mutation.error}</p>}
    <ul className="organization-member-list">
      {rows.map((row) => <li key={`${row.kind}:${row.id}`}>
        <div className="organization-member-identity">
          {row.image_path ? <img src={row.image_path} alt="" loading="lazy" /> : <CircleUser size={24} aria-hidden="true" />}
          <div>
            <button type="button" className="organization-member-link" onClick={() => onOpen(row)}>{row.name}</button>
            <small>{row.kind === "character" ? "PJ" : "PNJ"}{(row.role || row.character_class) && ` · ${row.role || row.character_class}`}</small>
          </div>
        </div>
        {director && <div className="row">
          {row.kind === "npc" && <ActionDialog label="Editar rango" icon={Pencil} primary={false}>
            {(close) => <MemberForm current={row} mutation={mutation} save={save} close={close} />}
          </ActionDialog>}
          <button type="button" disabled={mutation.busy} aria-label={`Retirar a ${row.name}`} onClick={() => {
            if (window.confirm(`¿Retirar a «${row.name}» de la organización?`)) mutation.run(() => save(row.kind, row.id, null, true));
          }}><UserMinus size={16} aria-hidden="true" /> Retirar</button>
        </div>}
      </li>)}
    </ul>
  </section>;
}
