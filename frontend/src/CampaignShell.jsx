import { useEffect, useId, useRef, useState } from "react";
import { Bell, BookOpen, Plus, ChevronDown, CircleUser, LogOut, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";

export function PageHeader({ title, description, actions }) {
  return <div className="page-heading">
    <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {actions && <div className="page-actions">{actions}</div>}
  </div>;
}

export function AppShell({ theme, accent, header, sidebar, page, children }) {
  return <div className="campaign-theme app-shell" data-theme={theme} style={{ "--campaign-accent": accent }}>
    <a className="app-skip-link" href="#campaign-content" onClick={(event) => {
      event.preventDefault();
      document.getElementById("campaign-content")?.focus();
    }}>Saltar al contenido</a>
    {header}
    {sidebar}
    <main id="campaign-content" tabIndex={-1} className="app-main" data-page={page}>{children}</main>
  </div>;
}

function CampaignSearch({ entries }) {
  const { t } = useTranslation();
  const inputId = useId();
  const search = useRef(null);
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLocaleLowerCase();
  const results = normalized.length < 2 ? [] : entries
    .filter(({ title }) => title.toLocaleLowerCase().includes(normalized)).slice(0, 8);

  return <details className="header-popover" ref={search} onToggle={(event) => {
    if (event.currentTarget.open) event.currentTarget.querySelector("input")?.focus();
  }} onKeyDown={(event) => {
    if (event.key === "Escape") { search.current.open = false; search.current.querySelector("summary")?.focus(); }
  }}>
    <summary aria-label={t("shell.search")}><Search size={19} aria-hidden="true" /><span>{t("shell.search")}</span></summary>
    <div className="header-panel">
      <label htmlFor={inputId}>{t("shell.search")}</label>
      <input id={inputId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div aria-live="polite">
        {normalized.length >= 2 && (results.length ? <ul className="header-results">{results.map((result) =>
          <li key={result.key}><button type="button" onClick={() => {
            search.current.open = false;
            setQuery("");
            result.open();
          }}><strong>{result.title}</strong><small>{result.section}</small></button></li>
        )}</ul> : <p>{t("shell.noResults")}</p>)}
      </div>
    </div>
  </details>;
}

export function AppHeader({ campaign, emblem, cover, selector, user, entries, notices, preferences, logout, authActions, createActions = [], onCreate }) {
  const { t } = useTranslation();
  return <header className="app-header" onKeyDown={(event) => {
    if (event.key !== "Escape") return;
    const popover = event.target.closest("details.header-popover");
    if (popover?.open) {
      popover.open = false;
      popover.querySelector("summary")?.focus();
    }
  }} style={{ "--identity-accent": campaign?.accent }}>
    {cover && <img className="app-identity-cover" src={cover} alt="" />}
    <div className="app-identity">
      {campaign ? <img src={emblem || `${import.meta.env.BASE_URL}d20.png`} alt="" width="48" height="48" /> : <BookOpen size={23} aria-hidden="true" />}
      <div>
        {campaign ? <><strong className="campaign-identity-title">{campaign.name}</strong>
          {campaign.description && <p>{campaign.description}</p>}</> : <span>{t("app.title")}</span>}
      </div>
    </div>
    {campaign && <div className="header-campaign">{selector}</div>}
    <div className="header-actions">
      {campaign ? <>
        {createActions.length > 0 && <details className="header-popover">
          <summary><Plus size={18} aria-hidden="true" /> {t("shell.create")}</summary>
          <div className="header-panel">
            {[...new Set(createActions.map(({ group }) => group))].map((group) => <div key={group}>
              <strong>{group}</strong>
              <ul className="header-results">{createActions.filter((action) => action.group === group).map((action) =>
                <li key={action.action}><button type="button" onClick={(event) => {
                  event.currentTarget.closest("details").open = false;
                  onCreate(action);
                }}>{action.label}</button></li>)}</ul>
            </div>)}
          </div>
        </details>}
        <CampaignSearch entries={entries} />
        <details className="header-popover">
          <summary aria-label={t("shell.notices")}><Bell size={20} aria-hidden="true" /></summary>
          <div className="header-panel"><strong>{t("shell.notices")}</strong>
            {notices.length > 0 ? <ul className="header-results">{notices.map(({ key, title, section, open }) =>
              <li key={key}><button type="button" onClick={(event) => {
                event.currentTarget.closest("details").open = false;
                open();
              }}><strong>{title}</strong><small>{section}</small></button></li>
            )}</ul> : <p>{t("shell.noNotices")}</p>}
          </div>
        </details>
        <details className="header-popover">
          <summary aria-label={t("shell.account")}><CircleUser size={20} aria-hidden="true" />
            <span>{user}</span><ChevronDown size={14} aria-hidden="true" /></summary>
          <div className="header-panel">{preferences}
            <button type="button" onClick={logout}><LogOut size={16} aria-hidden="true" /> {t("nav.logout")}</button>
          </div>
        </details>
      </> : <>{preferences}{authActions}</>}
    </div>
  </header>;
}

export function SideDialog({ title, close, children, guardChanges = false }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const changed = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    const previousFocus = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  function dismiss(event) {
    event.preventDefault();
    if (!guardChanges || !changed.current || window.confirm(t("shell.discardChanges"))) close();
  }

  return <dialog className="side-dialog" aria-label={title} ref={ref} onCancel={dismiss}
    onChange={() => { if (guardChanges) changed.current = true; }}>
    <div className="dialog-heading"><h2>{title}</h2>
      <button type="button" aria-label={t("shell.closeDialog")} onClick={dismiss}><X size={20} aria-hidden="true" /></button>
    </div>
    {children}
  </dialog>;
}
