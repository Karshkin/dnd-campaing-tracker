import { EmptyState } from "./DesignSystem";
import { useCallback, useRef, useState } from "react";
import { ArrowLeftRight, Coins, ImageIcon, Pencil, Trash2 } from "lucide-react";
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

function ItemEditor({ item, characterId, mutation, close }) {
  return <form className="form" onSubmit={async (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (await mutation.run(() => campaignChronicle.save("character_inventory", {
      ...(item ? {} : { character_id: characterId }),
      item_name: fields.get("item_name").trim(),
      quantity: Number(fields.get("quantity")), description: fields.get("description"),
    }, item?.id))) close();
  }}>
    <label>Nombre <input name="item_name" defaultValue={item?.item_name} required maxLength={120} /></label>
    <label>Cantidad <input name="quantity" type="number" min="1" max="1000000000" defaultValue={item?.quantity ?? 1} required /></label>
    <label>Descripción <textarea name="description" defaultValue={item?.description} maxLength={4000} /></label>
    <button disabled={mutation.busy}>Guardar objeto</button>
    {mutation.error && <p role="alert">{mutation.error}</p>}
  </form>;
}

export function CharacterInventory({ character, editable, groupAccess }) {
  const load = useCallback(async () => {
    const [[items, wallet], { groups, memberIds }, history] = await Promise.all([
      treasury.personal(character.id),
      groupAccess ? groupInventory.groups() : { groups: [], memberIds: [] },
      campaignChronicle.list("treasury_history", "created_at", { character_id: character.id }),
    ]);
    return { items, wallet, history, groups: groups.filter(({ id,archived_at }) => !archived_at && memberIds.includes(id)) };
  }, [character.id, groupAccess]);
  const { data,error,refresh } = useCampaignQuery(load);
  const mutation = useCampaignMutation(refresh);
  const request = useRef(null);

  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Cargando inventario personal…</p>;
  const weightKnown = data.items.length > 0 && data.items.every(({ details }) => details?.weight != null);
  return <section className="chronicle-panel personal-inventory">
    <h3>{character.name} · Inventario personal</h3>
    <section className="inventory-wallet-panel">
      <h4>Monedero personal</h4>
      <Wallet rows={data.wallet} />
      <div className="card-actions">
    {editable && <ActionDialog label="Ajustar monedas" icon={Coins} primary={false}>
      {(close) => <form className="form" onSubmit={async (event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const amount = Number(fields.get("amount")) * Number(fields.get("direction"));
        if (await mutation.run(() => treasury.adjustPersonalCoins(character.id, fields.get("coin"), amount))) close();
      }}>
        <label>Operación <select name="direction"><option value="1">Añadir</option><option value="-1">Retirar</option></select></label>
        <label>Moneda <select name="coin">
          {Object.entries({ cp: "Cobre", sp: "Plata", ep: "Electro", gp: "Oro", pp: "Platino" }).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select></label>
        <label>Cantidad <input type="number" name="amount" min="1" max="1000000000" required /></label>
        <button disabled={mutation.busy}>Guardar ajuste</button>
        {mutation.error && <p role="alert">{mutation.error}</p>}
      </form>}
    </ActionDialog>}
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
      </div>
    </section>
    <div className="inventory-list-heading row">
      <h4>Objetos personales</h4>
      {editable && <ActionDialog label="Añadir objeto">
        {(close) => <ItemEditor characterId={character.id} mutation={mutation} close={close} />}
      </ActionDialog>}
    </div>
    {weightKnown && <p>Peso total · {data.items.reduce((sum,item) => sum + item.details.weight * item.quantity,0)} lb</p>}
    {!data.items.length && <EmptyState>El inventario personal está vacío.</EmptyState>}
    {mutation.error && <p role="alert">{mutation.error}</p>}
    <ul className="treasure-grid entity-grid">{data.items.map((item) => <li key={item.id}>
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
        {editable && <div className="row">
          <ActionDialog label="Editar objeto" icon={Pencil} primary={false}>
            {(close) => <ItemEditor item={item} mutation={mutation} close={close} />}
          </ActionDialog>
          <ActionDialog label="Imagen del objeto" icon={ImageIcon} primary={false}>
            {(close) => <form className="form" onSubmit={async (event) => {
              event.preventDefault();
              const file = new FormData(event.currentTarget).get("image");
              if (await mutation.run(() => treasury.setPersonalArtwork(item, file))) close();
            }}>
              <label>Elegir imagen <input name="image" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" required /></label>
              <div className="row"><button disabled={mutation.busy}>Guardar imagen</button>
                {item.artwork_path && <button type="button" disabled={mutation.busy} onClick={async () => {
                  if (await mutation.run(() => treasury.setPersonalArtwork(item, null))) close();
                }}>Quitar imagen</button>}</div>
              {mutation.error && <p role="alert">{mutation.error}</p>}
            </form>}
          </ActionDialog>
          <button type="button" disabled={mutation.busy} onClick={() => {
          if (window.confirm(`¿Eliminar «${item.item_name}»?`)) mutation.run(async () => {
            const { error } = await supabase.from("character_inventory").delete().eq("character_id",character.id)
              .eq("id",item.id).select("id").single();
            if (error) throw error;
          });
        }}><Trash2 size={16} aria-hidden="true" /> Eliminar</button></div>}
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

export function PersonalInventory({ characters, editable, groupAccess }) {
  const [selected,setSelected] = useState(null);
  const character = characters.find(({ id }) => id === Number(selected)) ?? characters[0];
  if (!character) return <p>Crea un personaje para consultar su inventario personal.</p>;
  return <>
    <SelectRow label="Personaje propio" rows={characters} value={character.id} onChange={setSelected} />
    <CharacterInventory key={character.id} character={character} editable={editable} groupAccess={groupAccess} />
  </>;
}
