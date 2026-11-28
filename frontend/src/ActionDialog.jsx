import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { SideDialog } from "./CampaignShell";

export const CreationIntent = createContext(null);

export function useCreateAction(action, ready, open) {
  const intent = useContext(CreationIntent);
  useEffect(() => {
    if (ready && intent?.action === action) {
      open();
      intent.acknowledge();
    }
  }, [action, ready, open, intent]);
}

export function ActionDialog({ label, icon: Icon = Plus, children, primary = true, action }) {
  const [open, setOpen] = useState(false);
  const intent = useContext(CreationIntent);
  useEffect(() => {
    if (action && intent?.action === action) {
      setOpen(true);
      intent.acknowledge();
    }
  }, [action, intent]);
  return <>
    <button type="button" className={primary ? "primary-action" : undefined} onClick={() => setOpen(true)}>
      <Icon size={17} aria-hidden="true" /> {label}
    </button>
    {open && <SideDialog guardChanges title={label} close={() => setOpen(false)}>
      {typeof children === "function" ? children(() => setOpen(false)) : children}
    </SideDialog>}
  </>;
}

export function CreationForm({ onSubmit, onSaved, error, children }) {
  const [busy,setBusy] = useState(false);
  const [failure,setFailure] = useState("");
  const pending = useRef(false);
  return <form className="form" onSubmit={async (event) => {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure("");
    try {
      if (await onSubmit(event)) onSaved();
    } catch (err) {
      setFailure(err.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }}>
    <fieldset disabled={busy} className="creation-fields">{children}</fieldset>
    {(error || failure) && <p role="alert" className="error">{error || failure}</p>}
  </form>;
}

export function RelatedSelect({ label, options, selected, onSelect, empty, create }) {
  const [query,setQuery] = useState("");
  const [editing,setEditing] = useState(false);
  const [name,setName] = useState("");
  const [created,setCreated] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const pending = useRef(false);
  const choices = created && !options.some(({ id }) => id === created.id) ? [...options,created] : options;
  const visible = choices.filter(({ id,name }) => id === selected ||
    name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  async function add() {
    if (pending.current || !name.trim()) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const row = await create(name.trim());
      setCreated(row);
      onSelect(row.id);
      setName("");
      setEditing(false);
    } catch (err) {
      setError(err.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div className="related-select form">
    <label>Buscar {label.toLocaleLowerCase()} <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    <label>{label} <select value={selected ?? ""} onChange={(event) => onSelect(Number(event.target.value) || null)}>
      <option value="">{empty}</option>
      {visible.map(({ id,name }) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    {create && !editing && <button type="button" onClick={() => setEditing(true)}><Plus size={16} aria-hidden="true" /> Crear organización vinculada</button>}
    {editing && <div className="row">
      <label>Nombre de la nueva organización <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }} /></label>
      <button type="button" disabled={busy || !name.trim()} onClick={add}>Guardar organización</button>
      <button type="button" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
