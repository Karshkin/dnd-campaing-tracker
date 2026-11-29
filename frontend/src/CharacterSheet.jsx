import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "./character-sheet.css";
import { SideDialog } from "./CampaignShell";

export const defaultCharacterEmoji = "🧙";
const emojis = ["🧙", "🧝", "🧛", "🧚", "🥷", "🐉", "🐺", "🦊", "🦉", "🐈‍⬛", "🐻", "🦇", "⚔️", "🛡️", "🏹", "🪓", "🪄", "🔮", "📜", "🔥", "🌙", "💀", "🍀", "⚡"];
const fields = ["background", "equipment", "abilities", "appearance", "personality", "goals", "notes"];
const privateOptions = [...fields, "nivel20_url"];
const fieldLabel = (field) => field === "notes" ? "common.notes"
  : field === "nivel20_url" ? "characterSheet.nivel20Label" : `characterSheet.${field}`;

function nivel20Link(raw) {
  const value = raw?.trim();
  if (!value || !/^https:\/\/(www\.)?nivel20\.com\/[A-Za-z0-9]\S*$/.test(value)) return "";
  try {
    const url = new URL(value);
    return url.pathname !== "/" ? url.href : "";
  } catch {
    return "";
  }
}

export function sheetDraft(character = {}) {
  return {
    ...Object.fromEntries(["emoji", ...privateOptions].map((field) => [field, character[field] ?? ""])),
    private_fields: character.private_fields ?? [],
  };
}

export function SheetFields({ draft, onChange, visible = ["emoji", ...privateOptions] }) {
  const { t } = useTranslation();
  const fieldId = useId();
  return (
    <div className="character-sheet-fields">
      {visible.includes("emoji") && <label className="character-emoji-field">
        <span>{t("characterSheet.emoji")}</span>
        <select value={draft.emoji} onChange={(event) => onChange("emoji", event.target.value)}>
          <option value="">{defaultCharacterEmoji} {t("characterSheet.defaultEmoji")}</option>
          {emojis.map((emoji) => <option key={emoji} value={emoji}>{emoji}</option>)}
        </select>
      </label>}
      {visible.includes("nivel20_url") && <label className="character-nivel20-field">
        <span>{t("characterSheet.nivel20Label")}</span>
        <input type="url" inputMode="url" maxLength={2048} value={draft.nivel20_url}
          pattern={String.raw`https://(www\.)?nivel20\.com/[A-Za-z0-9]\S*`}
          placeholder="https://nivel20.com/…"
          onChange={(event) => {
            event.target.setCustomValidity("");
            onChange("nivel20_url", event.target.value.trim());
          }}
          onInvalid={(event) => event.target.setCustomValidity(t("characterSheet.nivel20Invalid"))}
        />
        <small>{t("characterSheet.nivel20Help")}</small>
      </label>}
      {fields.filter((field) => visible.includes(field)).map((field) => (
        <label key={field}>
          <span id={`${fieldId}-${field}`}>{t(fieldLabel(field))}</span>
          <textarea aria-labelledby={`${fieldId}-${field}`} rows={3} maxLength={4000} value={draft[field]}
            onChange={(event) => onChange(field, event.target.value)} />
        </label>
      ))}
      {visible.some((field) => privateOptions.includes(field)) && <PrivateFields options={privateOptions.filter((field) => visible.includes(field)).map((field) => [field, fieldLabel(field)])}
        selected={draft.private_fields} onChange={(next) => onChange("private_fields", next)}
        help="characterSheet.privacyHelp" />}
    </div>
  );
}

export function PrivateFields({ options, selected, onChange, help }) {
  const { t } = useTranslation();
  return (
    <fieldset className="character-privacy-options">
      <legend>{t("characterSheet.privateFields")}</legend>
      <p>{t(help)}</p>
      {options.map(([field, label]) => (
        <label key={field}>
          <input type="checkbox" checked={selected.includes(field)}
            onChange={(event) => onChange(event.target.checked
              ? [...selected, field]
              : selected.filter((item) => item !== field))} />
          {t(label).replace(/:$/, "")}
        </label>
      ))}
    </fieldset>
  );
}

const sectionFields = {
  summary: ["emoji", "appearance", "nivel20_url"],
  abilities: ["abilities", "equipment"],
  story: ["background", "personality", "goals", "notes"],
};

export function CharacterSheet({ character, editable, onSave, section, editing, onEditingChange, organizations = [] }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const editorSection = sectionFields[section] ? section : "summary";
  const editFields = sectionFields[editorSection];
  const populated = fields.filter((field) => (!section || sectionFields[section]?.includes(field)) && character[field]?.trim());
  const externalSheet = (!section || section === "summary") && nivel20Link(character.nivel20_url);
  const change = (field, value) => setDraft((current) => ({ ...current, [field]: value }));

  useEffect(() => {
    if (editing) {
      setDraft({
        ...sheetDraft(character), name: character.name, character_class: character.character_class,
        level: character.level, race: character.race, organization_id: character.organization_id,
      });
      setError("");
    }
  }, [editing, character.id]);

  function close() {
    if (!savingRef.current) onEditingChange(false);
  }

  async function save(event) {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(draft);
      onEditingChange(false);
    } catch (err) {
      setError(err.message || t("characterSheet.saveError"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <>
    {(!section || sectionFields[section]) && <section className="character-sheet-panel">
      <div className="character-section-heading">
        <h4>{t(section ? `characterSheet.sections.${section}` : "characterSheet.title")}</h4>
        {externalSheet && <a className="character-nivel20-link" href={externalSheet} target="_blank" rel="noopener noreferrer">
          {t("characterSheet.openNivel20")} <span aria-hidden="true">↗</span>
        </a>}
      </div>
      {populated.length ? <dl className="character-sheet-facts">
        {populated.map((field) => <div key={field}>
          <dt>{t(fieldLabel(field))}
            {character.private_fields?.includes(field) && <small> · {t("characterSheet.privateTag")}</small>}
          </dt>
          <dd>{character[field]}</dd>
        </div>)}
      </dl> : !externalSheet && <p className="character-sheet-empty">{t("characterSheet.empty")}</p>}
    </section>}
    {editable && editing && draft && <SideDialog title={t("characterSheet.edit")} close={close} guardChanges>
      <form className="form" onSubmit={save}>
        <fieldset disabled={saving} className="character-edit-fields">
          {editorSection === "summary" && <>
            <label>{t("common.name")}<input required maxLength={120} value={draft.name} onChange={(e) => change("name", e.target.value)} /></label>
            <label>{t("characters.class")}<input maxLength={50} value={draft.character_class} onChange={(e) => change("character_class", e.target.value)} /></label>
            <label>{t("characters.race")}<input maxLength={50} value={draft.race} onChange={(e) => change("race", e.target.value)} /></label>
            <label>{t("characters.level")}<input required type="number" min="1" max="20" value={draft.level} onChange={(e) => change("level", Number(e.target.value))} /></label>
            {organizations.length > 0 && <label>{t("organizations.title")}<select value={draft.organization_id ?? ""} onChange={(e) => change("organization_id", e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t("characters.noOrg")}</option>
              {organizations.map((org) => <option value={org.id} key={org.id}>{org.name}</option>)}
            </select></label>}
          </>}
          <SheetFields draft={draft} visible={editFields} onChange={change} />
          {error && <p role="alert">{error}</p>}
          <div className="row"><button type="submit">{t("common.save")}</button>
            <button type="button" onClick={close}>{t("common.cancel")}</button></div>
        </fieldset>
      </form>
    </SideDialog>}
  </>;
}

export function CharacterLightbox({ selection, close }) {
  const { t } = useTranslation();
  const dialog = useRef(null);
  const images = typeof selection === "string" ? [selection] : selection.images;
  const [index, setIndex] = useState(selection.index ?? 0);
  const step = (direction) => setIndex((current) => (current + direction + images.length) % images.length);

  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      trigger?.focus();
    };
  }, []);

  return <dialog ref={dialog} className="character-lightbox" aria-label={t("characterSheet.gallery")}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    onKeyDown={(event) => {
      if (images.length > 1 && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        step(event.key === "ArrowLeft" ? -1 : 1);
      }
    }}>
    <img src={images[index]} alt={t("characterSheet.image", { number: index + 1 })} />
    <div className="row">
      {images.length > 1 && <><button type="button" aria-label={t("characterSheet.previousImage")} onClick={() => step(-1)}>←</button>
        <span aria-live="polite">{index + 1} / {images.length}</span>
        <button type="button" aria-label={t("characterSheet.nextImage")} onClick={() => step(1)}>→</button></>}
      <button type="button" autoFocus onClick={close}>{t("characterSheet.closeViewer")}</button>
    </div>
  </dialog>;
}

export function ImageGallery({ editable, api, path, onView, manageVisibility = false, imageLabel = "characterSheet.image" }) {
  const { t } = useTranslation();
  const [images, setImages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [shared, setShared] = useState(false);

  useEffect(() => {
    let active = true;
    let latest = 0;
    const refresh = async () => {
      const request = ++latest;
      const result = await api(path);
      if (result.ok) {
        const rows = await result.json();
        if (active && request === latest) setImages(rows.filter(({ url }) => url));
      } else if (active) setError(t("characterSheet.imageError"));
      if (active && request === latest) setLoading(false);
    };
    refresh();
    const timer = setInterval(refresh, 12 * 60 * 1000);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [path, revision]);

  async function add(event) {
    const files = Array.from(event.currentTarget.files);
    event.currentTarget.value = "";
    setBusy(true);
    setError("");
    try {
      for (const file of files) {
        const body = manageVisibility ? new FormData() : file;
        if (manageVisibility) {
          body.set("file", file);
          body.set("shared", String(shared));
        }
        const response = await api(path, { method: "POST", body });
        if (!response.ok) {
          setError(t("characterSheet.imageError"));
          break;
        }
      }
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }

  async function setVisibility(id, shared) {
    setBusy(true);
    setError("");
    try {
      const result = await api(`${path}/${id}`, { method: "PUT", body: { shared } });
      if (!result.ok) setError(t("characterSheet.imageError"));
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }

  async function remove(id) {
    if (!window.confirm(t("characterSheet.confirmRemoveImage"))) return;
    setBusy(true);
    setError("");
    try {
      const result = await api(`${path}/${id}`, { method: "DELETE" });
      if (!result.ok) setError(t("characterSheet.imageError"));
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }

  return (
    <section className="character-sheet-panel">
      <div className="character-section-heading">
        <h4>{t("characterSheet.gallery")}</h4>
        {editable && (
          <label className="character-gallery-upload">
            <span>{t("characterSheet.addImages")}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/tiff"
              multiple disabled={busy} onChange={add} />
          </label>
        )}
      </div>
      {editable && manageVisibility && <label className="gallery-visibility">
        <input type="checkbox" checked={shared} disabled={busy} onChange={(event) => setShared(event.target.checked)} />
        {t("characterSheet.shareNewImages")}
      </label>}
      {error && <p role="alert">{error}</p>}
      {loading ? <p role="status">{t("common.loading")}</p> : images.length ? (
        <ul className="character-gallery-grid">
          {images.map(({ id, url, shared }, index) => (
            <li key={id}>
              {url && (
                <button type="button" className="character-gallery-image" onClick={() => onView(imageLabel === "characterSheet.image" ? { images: images.map((image) => image.url), index } : url)}>
                  <img src={url} alt={t(imageLabel, { number: index + 1 })} loading="lazy" />
                </button>
              )}
              {editable && <div className="row">
                {manageVisibility && <button type="button" disabled={busy} aria-pressed={shared}
                  onClick={() => setVisibility(id, !shared)}>{t(shared ? "characterSheet.makePrivate" : "characterSheet.shareImage")}</button>}
                <button type="button" disabled={busy} onClick={() => remove(id)}>{t("common.delete")}</button>
              </div>}
            </li>
          ))}
        </ul>
      ) : <p className="character-sheet-empty">{t("characterSheet.noImages")}</p>}
    </section>
  );
}
