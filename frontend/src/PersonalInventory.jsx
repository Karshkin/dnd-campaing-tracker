import { useCallback, useRef, useState } from "react";
import { ArrowLeftRight, Trash2 } from "lucide-react";
import { ActionDialog } from "./ActionDialog";
import { campaignChronicle, groupInventory, supabase, treasury } from "./campaign";
import { SelectRow, useCampaignMutation, useCampaignQuery } from "./ChronicleControls";
import { CurrencyAmount } from "./InventoryIcons";
import { ItemArtwork, ItemDetails, MovementEditor, Wallet } from "./Treasury";

function PersonalTransfer({ character, groups, busy, move, error }) {
  const [groupId, selectGroup] = useState(groups[0]?.id ?? "");
  const load = useCallback(() => groupId ? treasury.contents(groupId) : null, [groupId]);
  const contents = useCampaignQuery(load);
  return <>
    <SelectRow label="Grupo" rows={groups} value={groupId} onChange={selectGroup} required />
    {contents.error && <p role="alert">{contents.error}</p>}
    {contents.data && <MovementEditor key={groupId} groupId={groupId} mode="transfer" fixedCharacter={character.id}
      items={contents.data.items.filter((row) => row.group_id === Number(groupId))} busy={busy} onAdd={move} />}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function CharacterInventory({ character, editable }) {
  const load = useCallback(async () => {
    const [[items, wallet], { groups, memberIds }, history] = await Promise.all([
      treasury.personal(character.id),
      groupInventory.groups(),
      campaignChronicle.list("treasury_history", "created_at", { character_id: character.id }),
    ]);
    return { items, wallet, history, groups: groups.filter(({ id,archived_at }) => !archived_at && memberIds.includes(id)) };
  }, [character.id]);
  const { data,error,refresh } = useCampaignQuery(load);
  const mutation = useCampaignMutation(refresh);
  const request = useRef(null);

  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Cargando inventario personal…</p>;
  const weightKnown = data.items.length > 0 && data.items.every(({ details }) => details?.weight != null);
  return <section className="chronicle-panel personal-inventory">
    <h3>{character.name} · Inventario personal</h3>
    <h4>Monedero personal</h4>
    <Wallet rows={data.wallet} />
    {editable && data.groups.length > 0 && <ActionDialog label="Transferir con el grupo" icon={ArrowLeftRight} primary={false}>
      {(close) => <PersonalTransfer character={character} groups={data.groups} busy={mutation.busy} error={mutation.error}
        move={async (movement) => {
          const saved = await mutation.run(async () => {
            const fingerprint = JSON.stringify(movement);
            if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint,id: crypto.randomUUID() };
            await treasury.move([movement],null,request.current.id);
            request.current = null;
          });
          if (saved) close();
          return saved;
        }} />}
    </ActionDialog>}
    <div className="inventory-list-heading row">
      <h4>Objetos personales</h4>
      {editable && <ActionDialog label="Añadir objeto">
        {(close) => <form className="form" onSubmit={async (event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          if (await mutation.run(() => campaignChronicle.save("character_inventory", {
            character_id: character.id, item_name: fields.get("item_name").trim(),
            quantity: Number(fields.get("quantity")), description: fields.get("description"),
          }))) close();
        }}>
          <label>Nombre <input name="item_name" required maxLength={120} /></label>
          <label>Cantidad <input name="quantity" type="number" min="1" max="1000000000" defaultValue="1" required /></label>
          <details><summary>Descripción</summary><textarea name="description" aria-label="Descripción" /></details>
          <button disabled={mutation.busy}>Guardar objeto</button>
          {mutation.error && <p role="alert">{mutation.error}</p>}
        </form>}
      </ActionDialog>}
    </div>
    {weightKnown && <p>Peso total · {data.items.reduce((sum,item) => sum + item.details.weight * item.quantity,0)} lb</p>}
    {!data.items.length && <p>El inventario personal está vacío.</p>}
    {mutation.error && <p role="alert">{mutation.error}</p>}
    <ul className="treasure-grid">{data.items.map((item) => <li key={item.id}>
      <ItemArtwork path={item.artwork_path} name={item.item_name} category={item.details?.category} />
      <div><strong>{item.item_name}</strong> × {item.quantity}
        {item.details ? <ItemDetails details={item.details} /> : item.description && <p>{item.description}</p>}
        {editable ? <div className="row item-wear-controls">
          {[["equipped","Equipado"],["attuned","Sintonizado"]].map(([field,label]) => <label key={field}>
            <input type="checkbox" checked={item[field]} disabled={mutation.busy}
              onChange={(event) => mutation.run(() => campaignChronicle.save("character_inventory",
                { [field]: event.target.checked },item.id))} /> {label}
          </label>)}
        </div> : <small>{[item.equipped && "Equipado", item.attuned && "Sintonizado"].filter(Boolean).join(" · ")}</small>}
        {editable && <button type="button" disabled={mutation.busy} onClick={() => {
          if (window.confirm(`¿Eliminar «${item.item_name}»?`)) mutation.run(async () => {
            const { error } = await supabase.from("character_inventory").delete().eq("character_id",character.id)
              .eq("id",item.id).select("id").single();
            if (error) throw error;
          });
        }}><Trash2 size={16} aria-hidden="true" /> Eliminar</button>}
      </div>
    </li>)}</ul>
    {data.history.length > 0 && <details>
      <summary>Movimientos del personaje</summary>
      <ul className="chronicle-list">{data.history.slice().reverse().map((row) => <li key={row.id}>
        <time>{new Date(row.created_at).toLocaleString()}</time> · {row.operation === "to_group" ? "Al grupo" : "Desde el grupo"}
        {" · "}{row.denomination ? <CurrencyAmount amount={row.quantity} denomination={row.denomination} /> : `${row.quantity} × ${row.item}`}
      </li>)}</ul>
    </details>}
  </section>;
}

export function PersonalInventory({ characters, editable }) {
  const [selected,setSelected] = useState(null);
  const character = characters.find(({ id }) => id === Number(selected)) ?? characters[0];
  if (!character) return <p>Crea un personaje para consultar su inventario personal.</p>;
  return <>
    <SelectRow label="Personaje propio" rows={characters} value={character.id} onChange={setSelected} />
    <CharacterInventory key={character.id} character={character} editable={editable} />
  </>;
}
