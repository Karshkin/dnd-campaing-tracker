import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Gift, MinusCircle, Plus } from "lucide-react";
import { ActionDialog } from "./ActionDialog";
import { CoinIcon, CurrencyAmount, ItemCategoryIcon } from "./InventoryIcons";
import { campaignChronicle, treasury } from "./campaign";
import { SelectRow, useCampaignMutation, useCampaignQuery } from "./ChronicleControls";

export const denominations = { cp: "Cobre", sp: "Plata", ep: "Electro", gp: "Oro", pp: "Platino" };
const categories = { equipment: "Equipo", consumables: "Consumibles", materials: "Materiales", other: "Otros", coins: "Monedas (legado)" };
const rarities = { common: "Común", uncommon: "Poco común", rare: "Raro", very_rare: "Muy raro", legendary: "Legendario", artifact: "Artefacto" };
const operations = {
  deposit: "Ingreso", withdraw: "Retirada", consume: "Consumo", to_group: "De personaje a grupo",
  to_character: "De grupo a personaje", distribution: "Reparto", correction: "Corrección",
};
const asRows = (labels) => Object.entries(labels).map(([id, name]) => ({ id, name }));
const blankDetails = { category: "equipment", rarity: "common", weight: 0, value_gp: 0, description: "", quest_item: false, unidentified: false };

export function Wallet({ rows }) {
  const { t } = useTranslation();
  return <dl className="treasury-wallet">{Object.keys(denominations).map((key) => (
    <div key={key}><dt><CoinIcon denomination={key} decorative /> {t(`currency.${key}.name`)}</dt><dd>{rows.find(({ denomination }) => denomination === key)?.balance ?? 0}</dd></div>
  ))}</dl>;
}

export function ItemDetails({ details }) {
  if (!details) return null;
  return <span> · {rarities[details.rarity]} · {details.weight} lb · <CurrencyAmount amount={details.value_gp} denomination="gp" />
    {details.quest_item && " · Objeto de misión"}{details.unidentified && " · Sin identificar"}
    {details.description && <> · {details.description}</>}
  </span>;
}

export function MovementEditor({ groupId, characters, items, busy, onAdd, closure = false, depositOnly = false, mode, fixedCharacter }) {
  const [operation, setOperation] = useState(mode === "transfer" ? "to_character" : mode === "object" || mode === "money" ? "deposit" : mode ?? (closure ? "distribution" : "deposit"));
  const [currency, setCurrency] = useState(closure || ["money", "withdraw", "distribution"].includes(mode) ? "gp" : "");
  const [character, setCharacter] = useState(fixedCharacter ?? "");
  const [item, setItem] = useState("");
  const [details, setDetails] = useState(blankDetails);
  const load = useCallback(() => character && operation === "to_group" ? treasury.personal(character) : null, [character, operation]);
  const personal = useCampaignQuery(load);
  const transfer = ["to_group", "to_character", "distribution"].includes(operation);
  const source = operation === "to_group" ? personal.data?.[0] ?? [] : items;
  const coinOptions = asRows(denominations);
  const operationOptions = depositOnly ? { deposit: operations.deposit } : closure
    ? { distribution: operations.distribution, to_character: operations.to_character }
    : Object.fromEntries(Object.entries(operations).filter(([key]) => key !== "correction"));

  function setDetail(event) {
    const input = event.target;
    const value = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) : input.value;
    setDetails((previous) => ({ ...previous, [input.name]: value }));
  }

  return <form className="form" onSubmit={async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await onAdd({
      group_id: groupId, operation, quantity: Number(fields.get("quantity")), denomination: currency || null,
      character_id: transfer ? Number(character) : null, item_id: currency ? null : Number(item) || null,
      name: fields.get("name"), details,
    })) {
      setItem("");
      setDetails(blankDetails);
      form.elements.quantity.value = "1";
      if (form.elements.name) form.elements.name.value = "";
    }
  }}>
    {(!mode || mode === "transfer") && <SelectRow label="Operación" rows={asRows(mode === "transfer" ? { to_character: operations.to_character, to_group: operations.to_group } : operationOptions)} value={operation} onChange={(value) => {
      setOperation(value);
      setItem("");
      if (value === "distribution" && !currency) setCurrency("gp");
    }} />}
    {mode !== "object" && <SelectRow label="Tipo" rows={coinOptions} value={currency} onChange={setCurrency}
      empty={["money","distribution"].includes(mode) || operation === "distribution" ? undefined : "Objeto"} />}

    {transfer && fixedCharacter == null && <SelectRow label="Personaje" rows={characters} value={character}
      onChange={(value) => { setCharacter(value); setItem(""); }} empty="Selecciona un personaje" required />}
    {operation === "to_group" && personal.error && <p role="alert">{personal.error}</p>}
    {operation === "to_group" && currency && personal.data && <Wallet rows={personal.data[1]} />}
    {!currency && (operation === "deposit" ? <>
      <label>Nombre <input name="name" maxLength={120} required /></label>
      <SelectRow label="Categoría" rows={asRows(categories).filter(({ id }) => id !== "coins")} value={details.category}
          onChange={(category) => setDetails({ ...details, category })} />
      <details><summary>Detalles del objeto</summary>
      <div className="chronicle-actions">
        <SelectRow label="Rareza" rows={asRows(rarities)} value={details.rarity}
          onChange={(rarity) => setDetails({ ...details, rarity })} />
        <label>Peso unitario (lb) <input name="weight" type="number" min="0" step="any" value={details.weight} onChange={setDetail} /></label>
        <label>Valor unitario (po) <input name="value_gp" type="number" min="0" step="any" value={details.value_gp} onChange={setDetail} /></label>
      </div>
      <label>Descripción <textarea name="description" value={details.description} onChange={setDetail} /></label>
      <div className="chronicle-actions">
        <label>Objeto de misión <input name="quest_item" type="checkbox" checked={details.quest_item} onChange={setDetail} /></label>
        <label>Sin identificar <input name="unidentified" type="checkbox" checked={details.unidentified} onChange={setDetail} /></label>
      </div>
      </details>
    </> : <SelectRow label="Objeto" rows={source.map((row) => ({ ...row, name: `${row.name ?? row.item_name} × ${row.quantity}` }))}
      value={item} onChange={setItem} empty="Selecciona un objeto" required />)}
    <label>Cantidad {currency && <CoinIcon denomination={currency} decorative />} <input name="quantity" type="number" min="1" max="1000000000" defaultValue="1" required /></label>
    <button disabled={busy || (transfer && !character)}>{closure || operation === "distribution" ? "Añadir al reparto" : "Registrar movimiento"}</button>
  </form>;
}

export function ItemArtwork({ path, name, category }) {
  const load = useCallback(() => treasury.artwork(path), [path]);
  const { data } = useCampaignQuery(load);
  return data ? <a href={data} target="_blank" rel="noreferrer" aria-label={`Ampliar imagen de ${name}`}>
    <img className="treasure-thumbnail" src={data} alt={name} loading="lazy" />
  </a> : <span className="treasure-thumbnail treasure-placeholder" aria-hidden="true"><ItemCategoryIcon category={category} name={name} /></span>;
}

export function Treasury({ groupId, characters, revision, onMove, director, userId, archived }) {
  const load = useCallback(async () => {
    const [contents, sessions] = await Promise.all([
      treasury.contents(groupId), campaignChronicle.list("chronicle_sessions", "played_on"),
    ]);
    return { ...contents, sessions };
  }, [groupId]);
  const { data, error, refresh } = useCampaignQuery(load, revision);
  const mutation = useCampaignMutation(refresh);
  const [session, setSession] = useState("");
  const [filter, setFilter] = useState("");
  const [historySession, setHistorySession] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [grid, setGrid] = useState(true);
  const [distribution, setDistribution] = useState([]);
  const request = useRef(null);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Cargando tesoro…</p>;
  const { wallet, items, history, sessions } = data;

  function commit(movements) {
    return mutation.run(async () => {
      const fingerprint = JSON.stringify([movements, session]);
      if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
      await treasury.move(movements, session, request.current.id);
      request.current = null;
      onMove();
    });
  }

  return <div className="chronicle-panel">
    <h4>Monedero</h4>
    <Wallet rows={wallet} />
    {!archived && <div className="chronicle-actions inventory-primary-actions">
      {[
        ["money", "Ingresar dinero", ArrowDownToLine],
        ["withdraw", "Retirar", ArrowUpFromLine],
        ["transfer", "Transferir", ArrowLeftRight],
        ["distribution", "Repartir", Gift],
        ["consume", "Consumir objeto", MinusCircle],
      ].map(([mode,label,icon]) => <ActionDialog key={mode} label={label} icon={icon} primary={false}>
        {(close) => <>
          <SelectRow label="Sesión del movimiento" rows={sessions} value={session} onChange={setSession} empty="Sin sesión" />
          <MovementEditor groupId={groupId} items={items} characters={characters} busy={mutation.busy} mode={mode}
            onAdd={async (movement) => {
              if (mode === "distribution") {
                setDistribution((previous) => [...previous, movement]);
                return true;
              }
              const saved = await commit([movement]);
              if (saved) close();
              return saved;
            }} />
          {mode === "distribution" && distribution.length > 0 && <div>
            <ul>{distribution.map((row, index) => <li key={index}>{characters.find(({ id }) => id === row.character_id)?.name}
              {" · "}<CurrencyAmount amount={row.quantity} denomination={row.denomination} />
              <button type="button" disabled={mutation.busy} onClick={() => setDistribution(distribution.filter((_, i) => index !== i))}>Quitar</button>
            </li>)}</ul>
            <button type="button" disabled={mutation.busy} onClick={async () => {
              if (await commit(distribution)) { setDistribution([]); close(); }
            }}>Confirmar reparto</button>
          </div>}
          {mutation.error && <p role="alert" className="error">{mutation.error}</p>}
        </>}
      </ActionDialog>)}
    </div>}
    <div className="inventory-list-heading row">
      <h4>Objetos del grupo</h4>
      {!archived && <ActionDialog label="Añadir objeto" icon={Plus}>
        {(close) => <>
          <MovementEditor groupId={groupId} items={items} characters={characters} busy={mutation.busy} mode="object"
            onAdd={async (movement) => {
              const saved = await commit([movement]);
              if (saved) close();
              return saved;
            }} />
          {mutation.error && <p role="alert" className="error">{mutation.error}</p>}
        </>}
      </ActionDialog>}
    </div>
    <div className="chronicle-actions">
      <label>Buscar objetos <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <SelectRow label="Categoría" rows={asRows(categories)} value={category} onChange={setCategory} empty="Todas" />
      <button type="button" aria-pressed={grid} onClick={() => setGrid(!grid)}>{grid ? "Ver listado" : "Ver cuadrícula"}</button>
    </div>
    <ul className={grid ? "treasure-grid" : "treasure-list"}>{items.filter((row) => (!category || row.category === category)
      && row.name.toLowerCase().includes(search.toLowerCase())).map((row) => (
      <li key={row.id}>
        <ItemArtwork key={row.artwork_path} path={row.artwork_path} name={row.name} category={row.category} />
        <div><strong>{row.name}</strong> × {row.quantity} · {categories[row.category]}
          <ItemDetails details={row.details} />
          {!archived && (director || row.contributed_by === userId) && <div className="chronicle-actions">
            <label>{row.artwork_path ? "Sustituir imagen" : "Añadir imagen"}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                disabled={mutation.busy} onChange={(event) => {
                  const file = event.target.files[0];
                  event.target.value = "";
                  if (file) mutation.run(() => treasury.setArtwork(row, file));
                }} />
            </label>
            {row.artwork_path && <button type="button" disabled={mutation.busy}
              onClick={() => mutation.run(() => treasury.setArtwork(row, null))}>Quitar imagen</button>}
          </div>}
        </div>
      </li>
    ))}</ul>
    {!items.length && <p>El inventario grupal está vacío.</p>}
    <details>
      <summary>Historial de movimientos</summary>
      <div className="chronicle-actions">
        <SelectRow label="Operación" rows={asRows(operations)} value={filter} onChange={setFilter} empty="Todas" />
        <SelectRow label="Sesión" rows={sessions} value={historySession} onChange={setHistorySession} empty="Todas" />
      </div>
      <ul className="chronicle-list">{history.slice().reverse().filter((row) =>
        (!filter || row.operation === filter) && (!historySession || row.session_id === historySession)).map((row) => (
        <li key={row.id}><time>{new Date(row.created_at).toLocaleString()}</time> · {row.author_name} · {operations[row.operation]}
          {" · "}{row.denomination
            ? <CurrencyAmount amount={row.quantity} denomination={row.denomination} />
            : `${row.quantity} × ${row.item}`}
          {row.character_id && <> · {characters.find(({ id }) => id === row.character_id)?.name ?? `Personaje #${row.character_id}`}</>}
          {row.session_id && <> · {sessions.find(({ id }) => id === row.session_id)?.title}</>}
        </li>
      ))}</ul>
    </details>
  </div>;
}
