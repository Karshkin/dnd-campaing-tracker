import { ActionMenu, DataTable, EmptyState, EntityCard, EntityGrid, FilterBar, SearchBar, StatusBadge, matchesSearch } from "./DesignSystem";
import { CharacterInventory, PersonalInventory } from "./PersonalInventory";
import { ActionDialog, CreationForm, CreationIntent, RelatedSelect } from "./ActionDialog";
import { HarptosCalendar } from "./HarptosCalendar";
import { Encounters } from "./Encounters";
import { Merchants } from "./Merchants";
import { AtlasRoutes } from "./MapRoutes";
import { Dashboard } from "./Dashboard";
import { Investigation } from "./Investigation";
import { Correspondence } from "./Correspondence";
import { VisibilityEditor } from "./VisibilityEditor";
import { AtlasMap } from "./AtlasMap";
import { AtlasDescription } from "./AtlasDescription";
import { markerCategory } from "./atlasMarkers";
import { AppHeader, AppShell, PageHeader, SideDialog } from "./CampaignShell";
import { Castle, CircleUser, ImageIcon, Map, MapPin, MapPinned, RefreshCw, Skull } from "lucide-react";
import { CampaignNavigation } from "./CampaignNavigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from 'react-i18next';

import { ImageGallery, CharacterLightbox, CharacterSheet, SheetFields, sheetDraft } from "./CharacterSheet";
import { CampaignEntryTools, EntryPrivacy } from "./CampaignEntryEditor";
import { CampaignComments } from "./CampaignComments";
import { GroupInventory } from "./GroupInventory";
import { Achievements } from "./Achievements";
import { CollaborativeDiary } from "./CollaborativeDiary";
import { Chronicle } from "./Chronicle";
import { IndividualReputation, Reputation } from "./Reputation";
import { OrganizationMembers } from "./OrganizationMembers";
import { CampaignAppearance, CampaignSelector, CampaignWorkspace } from "./CampaignWorkspace";
import { campaignInvitations, campaignLink, campaignRequest, campaignSettings, readProfile, selectedCampaignRef, supabase } from "./campaign";
const PAGE_KEYS = ["tracker", "characters", "bestiary", "organizations", "npcs", "admin"];
const PERMISSION_OPTIONS = ["none", "view", "edit", "admin"];
const PERMISSION_RANK = { none: 0, view: 1, edit: 2, admin: 3 };

const languages = [
  { code: "ca", name: "Català" },
  { code: "es", name: "Español" },
  { code: "en", name: "English" },
];

function LanguagePicker() {
  const { t, i18n } = useTranslation();
  return <label className="language-setting">{t("nav.language")}
    <select value={i18n.resolvedLanguage} onChange={(event) => i18n.changeLanguage(event.target.value)}>
      {languages.map(({ code, name }) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
  </label>;
}

const emptyCollection = [];
const blankCharacter = () => ({
  name: "", character_class: "", level: 1, race: "", notes: "", organization_id: null, ...sheetDraft(),
});

function useCampaignData(path, enabled, onError) {
  const [data, setData] = useState(emptyCollection);
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    if (!enabled) {
      setData(emptyCollection);
      return;
    }
    const response = await campaignRequest(path);
    const payload = await response.json();
    if (request !== latest.current) return;
    if (response.ok) setData(payload);
    else onError(payload.detail);
  }, [path, enabled, onError]);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    const timer = setInterval(refresh, 12 * 60 * 1000);
    return () => {
      ++latest.current;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  return [enabled ? data : emptyCollection, refresh];
}

function hasLevel(actual, required) {
  return (PERMISSION_RANK[actual] ?? 0) >= (PERMISSION_RANK[required] ?? 0);
}

// ===== MAIN APP =====
const views = ["home", "calendar", "encounters", "correspondence", "investigation", "tracker", "chronicle", "inventory", "merchants", "characters", "bestiary", "organizations", "npcs", "admin", "login", "register"];
const parseView = () => {
  const view = window.location.hash.replace(/^#\/?/, "");
  return view === "resources" ? "inventory" : views.includes(view) ? view : "tracker";
};

function App() {
  const { t } = useTranslation();
  const [session, setSession] = useState(undefined);

  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      setSession(currentSession);
    });
    return () => subscription.unsubscribe();
  }, []);

  if (!supabase) return <main><p className="error">{t("auth.configurationMissing")}</p></main>;
  if (session === undefined) return <main><p role="status">{t("auth.loadingSession")}</p></main>;
  if (!session) return <Campaign key="guest" session={null} />;
  return (
    <CampaignWorkspace key={session.user.id} userId={session.user.id}>
      {(workspace) => <Campaign key={workspace.campaign.id} session={session} {...workspace} />}
    </CampaignWorkspace>
  );
}

function Campaign({ session, campaign, campaigns = [], images = {}, isSuperadmin = false, onSaved }) {
  const [entityAnchor, setEntityAnchor] = useState(null);
  const [directorySearch, setDirectorySearch] = useState({});
  const [adminSection, setAdminSection] = useState(null);
  const searchFor = (view) => directorySearch[view] ?? "";
  const setSearchFor = (view) => (value) => setDirectorySearch((current) => ({ ...current, [view]: value }));
  const directoryFilter = (view, label) => <FilterBar>
    <SearchBar label={label} value={searchFor(view)} onChange={setSearchFor(view)} />
  </FilterBar>;
  const [linkedPlace, setLinkedPlace] = useState(null);
  const [hiddenMarkerTypes, setHiddenMarkerTypes] = useState([]);
  const openAtlasPlace = (place) => {
    setHiddenMarkerTypes((types) => types.filter((type) => type !== markerCategory(place)));
    setLinkedPlace({ ...place });
  };
  const [requestedDiary, setRequestedDiary] = useState(null);
  const [closedSessions, setClosedSessions] = useState(0);
  const [routeView, setActiveView] = useState(() => session && ["login", "register"].includes(parseView())
    ? "tracker"
    : parseView());
  const activeView = session || routeView === "register" ? routeView : "login";
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const [operationError, setOperationError] = useState("");
  const [pending, setPending] = useState(0);

  useEffect(() => {
    const handlePop = () => {
      if (/^#\/?resources$/.test(window.location.hash)) setInventoryTab("group");
      setActiveView(parseView());
    };
    window.addEventListener("hashchange", handlePop);
    return () => window.removeEventListener("hashchange", handlePop);
  }, []);

  const navigate = (view) => {
    window.location.hash = view === "tracker" ? "" : `/${view}`;
    setActiveView(view);
  };

  useEffect(() => {
    if (!entityAnchor || entityAnchor.view !== activeView) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(entityAnchor.id);
      const profile = target?.querySelector("details.entity-detail");
      if (profile) profile.open = true;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
      setEntityAnchor(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [activeView, entityAnchor]);

  const request = async (path, options) => {
    const mutation = options?.method && options.method !== "GET";
    if (mutation) {
      setOperationError("");
      setPending((count) => count + 1);
    }
    try {
      const response = await campaignRequest(path, options);
      if (!response.ok) setOperationError((await response.json()).detail);
      return response;
    } finally {
      if (mutation) setPending((count) => count - 1);
    }
  };

  const isAuthenticated = Boolean(session);
  const userId = session?.user.id;
  const [currentUser, setCurrentUser] = useState(null);
  const [pagePermissions, setPagePermissions] = useState({});
  const [loginData, setLoginData] = useState({ email: "", password: "" });
  const [registerData, setRegisterData] = useState({ username: "", email: "", password: "", confirmPassword: "" });
  const [loginError, setLoginError] = useState("");
  const [registerError, setRegisterError] = useState("");
  const [registerNotice, setRegisterNotice] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const hasPagePermission = (pageKey, requiredLevel = "view") =>
    hasLevel(pagePermissions[pageKey], requiredLevel);
  const canManageAdmin = hasPagePermission("admin", "admin");
  const canViewGroupInventory = hasPagePermission("tracker");

  // Campaign/Public data
  const [events, refreshEvents] = useCampaignData("/events", hasPagePermission("tracker"), setOperationError);
  const [resources, refreshResources] = useCampaignData("/resources", hasPagePermission("tracker"), setOperationError);
  const [diaryEntries, refreshDiaryEntries] = useCampaignData("/diary", hasPagePermission("tracker"), setOperationError);
  const [creatures, refreshCreatures] = useCampaignData("/creatures", hasPagePermission("bestiary"), setOperationError);
  const [allies, refreshAllies] = useCampaignData("/allies", hasPagePermission("npcs"), setOperationError);
  const [maps, refreshMaps] = useCampaignData("/maps", hasPagePermission("tracker") || canManageAdmin, setOperationError);
  const hasTrackerMap = maps.length > 0;
  const [organizations, refreshOrganizations] = useCampaignData("/organizations", hasPagePermission("organizations"), setOperationError);
  const [orgDraft, setOrgDraft] = useState({ name: "", description: "" });
  const [orgImageFile, setOrgImageFile] = useState(null);
  const [selectedOrgRecord, setSelectedOrg] = useState(null);
  const selectedOrg = organizations.find((row) => row.id === selectedOrgRecord?.id) ?? null;
  const [selectedOrgImage, setSelectedOrgImage] = useState(null);
  const [reputationRevision, setReputationRevision] = useState(0);
  const refreshReputation = () => setReputationRevision((current) => current + 1);
  const [orgError, setOrgError] = useState("");

  // Map state
  const [manageMapsOpen, setManageMapsOpen] = useState(false);
  const [placingMarker, setPlacingMarker] = useState(false);
  const [trackerMapRecord, setTrackerMap] = useState(null);
  const trackerMap = maps.find((row) => row.id === trackerMapRecord?.id) ?? null;
  const poiRequest = useRef(0);
  const [trackerMapPOIs, setTrackerMapPOIs] = useState([]);   // tracker view
  const mapPlaces = trackerMapPOIs.filter((row) => row.map_id === trackerMap?.id);
  const listedPlaces = mapPlaces.filter((row) => !hiddenMarkerTypes.includes(markerCategory(row))
    && matchesSearch(searchFor("tracker"), row.title, row.description));

  // POI draft (pending placement)

  // Tracker view: unified marker placement for authenticated users
  const [trackerMarkerDraft, setTrackerMarkerDraft] = useState(null); // { latitude, longitude }
  const [trackerMarkerForm, setTrackerMarkerForm] = useState({ title: "", description: "", kind: "poi", poi_type: "location", event_type: "event" });
  const [trackerMarkerImageFile, setTrackerMarkerImageFile] = useState(null);
  const [editingPoi, setEditingPoi] = useState(null); // { id, title, description, poi_type }
  const [editingPoiImageFile, setEditingPoiImageFile] = useState(null);

  const [editingEvent, setEditingEvent] = useState(null); // { id, title, description, event_type, latitude, longitude, map_id }
  const [editingEventImageFile, setEditingEventImageFile] = useState(null);

  // Admin: users list
  const [users, setUsers] = useState([]);
  const [inviteName, setInviteName] = useState("");
  const [userManagementError, setUserManagementError] = useState("");

  // User-specific data
  const [characters, refreshCharacters] = useCampaignData("/characters", hasPagePermission("characters"), setOperationError);
  const commentAuthors = characters.filter((character) => character.user_id === userId);
  const [companions] = useCampaignData("/character-companions",
    hasPagePermission("characters") && !currentUser?.is_admin, setOperationError);
  const [selectedCharacterRecord, setSelectedCharacter] = useState(null);
  const selectedCharacter = [...characters, ...companions].find((row) => row.id === selectedCharacterRecord?.id) ?? null;
  const ownsSelectedCharacter = Boolean(userId && selectedCharacter?.user_id === userId);
  const [characterSection, setCharacterSection] = useState("summary");
  const [editingCharacter, setEditingCharacter] = useState(false);
  const canEditSelectedCharacter = ownsSelectedCharacter && hasPagePermission("characters", "edit");
  const [createIntent, setCreateIntent] = useState(null);
  const [inventoryTab, setInventoryTab] = useState(() => /^#\/?resources$/.test(window.location.hash) ? "group" : null);
  const visibleInventoryTab = canViewGroupInventory ? inventoryTab ?? (commentAuthors.length ? "personal" : "group") : "personal";
  const [characterDiary, setCharacterDiary] = useState({ loading: true, entries: [] });

  // Form drafts
  const [resourceDraft, setResourceDraft] = useState({ name: "", quantity: 0, notes: "" });
  const [resourceImageFile, setResourceImageFile] = useState(null);
  const [selectedResourceImage, setSelectedResourceImage] = useState(null); // URL string for lightbox
  const [characterDraft, setCharacterDraft] = useState(blankCharacter);
  const [characterImageFile, setCharacterImageFile] = useState(null);
  const [selectedCharacterImage, setSelectedCharacterImage] = useState(null);
  const [creatureDraft, setCreatureDraft] = useState({ name: "", creature_type: "", challenge_rating: "", armor_class: 0, hit_points: "", speed: "", abilities: "", weaknesses: "", resistances: "", immunities: "", notes: "" });
  const [creatureImageFile, setCreatureImageFile] = useState(null);
  const [selectedCreatureImage, setSelectedCreatureImage] = useState(null);
  const [allyDraft, setAllyDraft] = useState({ name: "", role: "", location: "", relationship: "", notes: "", organization_id: null });
  const [allyImageFile, setAllyImageFile] = useState(null);
  const [selectedAllyImage, setSelectedAllyImage] = useState(null);
  const [charDiaryDraft, setCharDiaryDraft] = useState({ title: "", content: "" });

  // Error states
  const [resourceError, setResourceError] = useState("");
  const [characterError, setCharacterError] = useState("");
  const [creatureError, setCreatureError] = useState("");
  const [allyError, setAllyError] = useState("");

  // Helper: read error messages
  const readErrorMessage = async (response, fallbackText) => {
    try {
      const payload = await response.json();
      return payload.detail ?? fallbackText;
    } catch {
      return fallbackText;
    }
  };

  // Auth changes remount this component on account changes, clearing private data.
  useEffect(() => {
    if (!userId) return;
    let mounted = true;
    let version = 0;
    const refreshProfile = async () => {
      const requestVersion = ++version;
      try {
        const profile = await readProfile();
        if (!mounted || requestVersion !== version) return;
        if (!profile) {
          window.location.reload();
          return;
        }
        setCurrentUser(profile);
        setPagePermissions(Object.fromEntries(
          profile.permissions.map(({ page_key, permission_level }) => [page_key, permission_level]),
        ));
      } catch (error) {
        if (mounted && requestVersion === version) setOperationError(error.message);
      }
    };
    refreshProfile();
    window.addEventListener("focus", refreshProfile);
    const timer = setInterval(refreshProfile, 60_000);
    return () => {
      mounted = false;
      clearInterval(timer);
      window.removeEventListener("focus", refreshProfile);
    };
  }, [userId]);

  const login = async (event) => {
    event.preventDefault();
    setLoginError("");
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: loginData.email.trim(),
        password: loginData.password,
      });
      if (error) setLoginError(error.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const register = async (event) => {
    event.preventDefault();
    setRegisterError("");
    if (registerData.password !== registerData.confirmPassword) {
      setRegisterError(t("auth.passwordMismatch"));
      return;
    }
    if (registerData.password.length < 8) {
      setRegisterError(t("auth.passwordTooShort"));
      return;
    }

    setAuthBusy(true);
    try {
      const invite = new URLSearchParams(window.location.search).get("invite");
      if ((selectedCampaignRef || invite) && (!invite || !await campaignInvitations.check(invite))) {
        setRegisterError(t("campaigns.invitationUnavailable"));
        return;
      }
      const email = registerData.email.trim();
      const { data, error } = await supabase.auth.signUp({
        email,
        password: registerData.password,
        options: {
          data: {
            username: registerData.username.trim(),
            ...(invite ? { campaign_invite: invite } : {}),
          },
          emailRedirectTo: campaignLink(selectedCampaignRef, "", invite).href,
        },
      });
      if (error) {
        setRegisterError(error.message);
        return;
      }
      setRegisterData({ username: "", email: "", password: "", confirmPassword: "" });
      setLoginData({ email, password: "" });
      if (!data.session) setRegisterNotice(t("auth.confirmEmail"));
      if (!data.session || !invite) navigate(data.session ? "tracker" : "login");
    } catch (error) {
      setRegisterError(error.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const logout = async () => {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) setOperationError(error.message);
    else navigate("login");
  };

  useEffect(() => {
    const requiredPermissions = {
      tracker: ["tracker", "view"],
      home: ["tracker", "view"],
      calendar: ["tracker", "view"],
      encounters: ["tracker", "view"],
      correspondence: ["tracker", "view"],
      investigation: ["tracker", "view"],
      chronicle: ["tracker", "view"],
      merchants: ["tracker", "view"],
      characters: ["characters", "view"],
      bestiary: ["bestiary", "view"],
      organizations: ["organizations", "view"],
      npcs: ["npcs", "view"],
      admin: ["admin", "admin"],
    };

    if (["login", "register"].includes(activeView)) {
      if (isAuthenticated) navigate("tracker");
      return;
    }
    if (!isAuthenticated || !currentUser) return;

    if (activeView === "inventory" && !hasPagePermission("tracker") && !hasPagePermission("characters")) {
      navigate("tracker");
      return;
    }
    const config = requiredPermissions[activeView];
    if (!config) {
      return;
    }

    const [pageKey, level] = config;
    if (!hasPagePermission(pageKey, level)) {
      navigate("tracker");
    }
  }, [activeView, isAuthenticated, currentUser, pagePermissions]);

  // Campaign: Delete Event
  const deleteEvent = async (id) => {
    await request(`/events/${id}`, {
      method: "DELETE",
    });
    refreshEvents();
  };

  // Resources: Submit Resource
  const submitResource = async (event) => {
    event.preventDefault();
    const response = await request(`/resources`, {
      method: "POST",
      body: { ...resourceDraft, quantity: Number(resourceDraft.quantity) },
    });
    if (response.ok) {
      const created = await response.json();
      if (resourceImageFile) {
        const fd = new FormData();
        fd.append("file", resourceImageFile);
        await request(`/resources/${created.id}/image`, {
          method: "POST",
          body: fd,
        });
        setResourceImageFile(null);
      }
      setResourceError("");
      setResourceDraft({ name: "", quantity: 0, notes: "" });
      await refreshResources();
      return true;
    }
    if (response.status === 401) {
      logout();
      setResourceError(t('auth.sessionExpired'));
      return;
    }
    setResourceError(await readErrorMessage(response, t('resources.createError')));
  };


  // Characters: Submit Character
  const submitCharacter = async (event) => {
    event.preventDefault();
    const response = await request(`/characters`, {
      method: "POST",
      body: characterDraft,
    });
    if (response.ok) {
      const created = await response.json();
      if (characterImageFile) {
        const fd = new FormData();
        fd.append("file", characterImageFile);
        await request(`/characters/${created.id}/image`, {
          method: "POST",
          body: fd,
        });
        setCharacterImageFile(null);
      }
      setCharacterError("");
      setCharacterDraft(blankCharacter());
      refreshCharacters();
      return true;
    }
    setCharacterError(await readErrorMessage(response, t('characters.createError')));
  };

  const saveCharacterSheet = async (characterId, draft) => {
    const result = await request(`/characters/${characterId}`, { method: "PUT", body: draft });
    if (!result.ok) throw new Error(await readErrorMessage(result, t("characterSheet.saveError")));
    await refreshCharacters();
    return true;
  };

  const uploadCharacterImage = async (characterId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    const response = await request(`/characters/${characterId}/image`, {
      method: "POST",
      body: fd,
    });
    if (response.ok) refreshCharacters();
    else setOperationError(await readErrorMessage(response, t("characterSheet.imageError")));
  };

  // Characters: Upload Sheet
  const uploadCharacterSheet = async (characterId, file) => {
    const formData = new FormData();
    formData.append("file", file);

    const response = await request(`/characters/${characterId}/upload-sheet`, {
      method: "POST",
      body: formData,
    });

    if (response.ok) {
      refreshCharacters();
      alert(t('characters.sheetUploaded'));
    } else {
      alert(t('characters.sheetUploadFailed'));
    }
  };

  // Characters: Delete Character
  const deleteCharacter = async (id) => {
    if (!confirm(t('characters.deleteConfirm'))) return;
    await request(`/characters/${id}`, {
      method: "DELETE",
    });
    refreshCharacters();
    if (selectedCharacter?.id === id) {
      setSelectedCharacter(null);
    }
  };

  const characterDetailRequest = useRef(0);
  const loadCharacterDetails = async (character) => {
    const requestId = ++characterDetailRequest.current;
    if (selectedCharacter?.id !== character.id) {
      setCharacterSection("summary");
      setEditingCharacter(false);
      setCharDiaryDraft({ title: "", content: "" });
    }
    setSelectedCharacter(character);
    setCharacterDiary({ loading: true, entries: [] });
    const diaryResponse = await request(`/characters/${character.id}/diary`);
    const diary = diaryResponse.ok ? await diaryResponse.json() : [];
    if (requestId !== characterDetailRequest.current) return;
    setCharacterDiary({ loading: false, entries: diary, failed: !diaryResponse.ok });
  };

  const addCharacterDiaryEntry = async (event) => {
    event.preventDefault();
    if (!selectedCharacter) return;

    const response = await request(`/characters/${selectedCharacter.id}/diary`, {
      method: "POST",
      body: { ...charDiaryDraft, character_id: selectedCharacter.id },
    });

    if (response.ok) {
      setCharDiaryDraft({ title: "", content: "" });
      loadCharacterDetails(selectedCharacter);
      return true;
    }
    throw new Error(await readErrorMessage(response, t("diary.createError")));

  };

  // Bestiary: Submit Creature
  const submitCreature = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const response = await request(`/creatures`, {
      method: "POST",
      body: { ...creatureDraft, private_fields: creatureDraft.private_fields ?? [] },
    });
    if (response.ok) {
      const created = await response.json();
      if (creatureImageFile) {
        const fd = new FormData();
        fd.append("file", creatureImageFile);
        await request(`/creatures/${created.id}/image`, {
          method: "POST",
          body: fd,
        });
        setCreatureImageFile(null);
      }
      form.reset();
      setCreatureError("");
      setCreatureDraft({ name: "", creature_type: "", challenge_rating: "", armor_class: 0, hit_points: "", speed: "", abilities: "", weaknesses: "", resistances: "", immunities: "", notes: "" });
      refreshCreatures();
      return true;
    }
    setCreatureError(await readErrorMessage(response, t("bestiary.createError")));
  };

  // Bestiary: Delete Creature
  const deleteCreature = async (id) => {
    await request(`/creatures/${id}`, {
      method: "DELETE",
    });
    refreshCreatures();
  };

  // Allies: Submit Ally
  const submitAlly = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const response = await request(`/allies`, {
      method: "POST",
      body: { ...allyDraft, private_fields: allyDraft.private_fields ?? [] },
    });
    if (response.ok) {
      const created = await response.json();
      if (allyImageFile) {
        const fd = new FormData();
        fd.append("file", allyImageFile);
        await request(`/allies/${created.id}/image`, {
          method: "POST",
          body: fd,
        });
        setAllyImageFile(null);
      }
      form.reset();
      setAllyError("");
      setAllyDraft({ name: "", role: "", location: "", relationship: "", notes: "", organization_id: null });
      refreshAllies();
      return true;
    }
    setAllyError(await readErrorMessage(response, t("npcs.createError")));
  };

  // Allies: Delete Ally
  const deleteAlly = async (id) => {
    await request(`/allies/${id}`, {
      method: "DELETE",
    });
    refreshAllies();
  };

  const uploadAllyImage = async (allyId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    await request(`/allies/${allyId}/image`, {
      method: "POST",
      body: fd,
    });
    refreshAllies();
  };

  const setAllyAlignment = async (allyId, alignment) => {
    await request(`/allies/${allyId}/alignment?alignment=${alignment}`, {
      method: "PATCH",
    });
    refreshAllies();
  };

  const uploadCreatureImage = async (creatureId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    await request(`/creatures/${creatureId}/image`, {
      method: "POST",
      body: fd,
    });
    refreshCreatures();
  };


  const submitOrganization = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const res = await request(`/organizations`, {
      method: "POST",
      body: { ...orgDraft, private_fields: orgDraft.private_fields ?? [] },
    });
    if (res.ok) {
      const created = await res.json();
      if (orgImageFile) {
        const fd = new FormData();
        fd.append("file", orgImageFile);
        await request(`/organizations/${created.id}/image`, {
          method: "POST",
          body: fd,
        });
        setOrgImageFile(null);
      }
      setOrgDraft({ name: "", description: "" });
      form.reset();
      setOrgError("");
      refreshOrganizations();
      return true;
    } else {
      setOrgError(await readErrorMessage(res, t("organizations.createError")));
    }
  };

  const deleteOrganization = async (id) => {
    await request(`/organizations/${id}`, { method: "DELETE" });
    if (selectedOrg?.id === id) setSelectedOrg(null);
    refreshOrganizations();
  };

  const uploadOrganizationImage = async (orgId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    await request(`/organizations/${orgId}/image`, {
      method: "POST",
      body: fd,
    });
    refreshOrganizations();
  };

  // Maps: Upload Map
  const uploadMap = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);

    const response = await request(`/maps`, {
      method: "POST",
      body: formData,
    });

    if (response.ok) {
      form.reset();
      refreshMaps();
      alert(t("admin.mapUploaded"));
    } else {
      alert(t("admin.mapUploadFailed"));
    }
  };

  // Maps: Delete Map
  const deleteMap = async (id) => {
    if (!confirm(t("admin.deleteMapConfirm"))) return;
    await request(`/maps/${id}`, {
      method: "DELETE",
    });
    refreshMaps();
  };

  // Maps: Load POIs for tracker view
  const loadTrackerMapPOIs = async (mapId) => {
    const version = ++poiRequest.current;
    try {
      const response = await request(`/maps/${mapId}/pois`);
      if (response.ok) {
        const points = await response.json();
        if (version === poiRequest.current) setTrackerMapPOIs(points);
      }
    } catch (error) {
      console.error(error);
    }
  };

  // Auto-select first map in tracker when maps load
  useEffect(() => {
    if (maps.length > 0 && !trackerMap) {
      setTrackerMap(maps[0]);
      loadTrackerMapPOIs(maps[0].id);
    }
  }, [maps]);

  const uploadMarkerImage = async (type, id, file) => {
    const formData = new FormData();
    formData.append("file", file);
    await request(`/${type}/${id}/image`, {
      method: "POST",
      body: formData,
    });
  };

  useEffect(() => {
    const refreshMapDetails = () => {
      if (!hasPagePermission("tracker")) return;
      if (trackerMap) loadTrackerMapPOIs(trackerMap.id);

      };
    window.addEventListener("focus", refreshMapDetails);
    const timer = setInterval(refreshMapDetails, 12 * 60 * 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refreshMapDetails);
    };
  }, [trackerMap?.id, pagePermissions.tracker]);

  // Tracker: submit unified marker (POI or event)
  const submitTrackerMarker = async (e) => {
    e.preventDefault();
    if (!trackerMarkerDraft || !trackerMap) return;
    const { title, description, kind, poi_type, event_type } = trackerMarkerForm;

    let newId = null;
    if (kind === "poi") {
      const res = await request(`/pois`, {
        method: "POST",
        body: { map_id: trackerMap.id, title, description, poi_type, latitude: trackerMarkerDraft.latitude, longitude: trackerMarkerDraft.longitude },
      });
      if (res.ok) { const d = await res.json(); newId = d.id; loadTrackerMapPOIs(trackerMap.id); }
    } else {
      const res = await request(`/events`, {
        method: "POST",
        body: { map_id: trackerMap.id, title, description, event_type, latitude: trackerMarkerDraft.latitude, longitude: trackerMarkerDraft.longitude },
      });
      if (res.ok) { const d = await res.json(); newId = d.id; refreshEvents(); }
    }

    if (!newId) return;
    if (trackerMarkerImageFile) {
      const type = kind === "poi" ? "pois" : "events";
      await uploadMarkerImage(type, newId, trackerMarkerImageFile);
      if (kind === "poi") loadTrackerMapPOIs(trackerMap.id);
      else refreshEvents();
    }

    setTrackerMarkerDraft(null);
    setTrackerMarkerForm({ title: "", description: "", kind: "poi", poi_type: "location", event_type: "event" });
    setTrackerMarkerImageFile(null);
  };

  // Tracker: delete a POI from the tracker view
  const deleteTrackerPOI = async (poiId) => {
    await request(`/pois/${poiId}`, { method: "DELETE" });
    if (trackerMap) loadTrackerMapPOIs(trackerMap.id);
  };

  const updatePOI = async (e) => {
    e.preventDefault();
    if (!editingPoi) return;
    const { id, title, description, poi_type } = editingPoi;
    const res = await request(`/pois/${id}`, {
      method: "PUT",
      body: { title, description, poi_type },
    });
    if (res.ok) {
      if (editingPoiImageFile) {
        await uploadMarkerImage("pois", id, editingPoiImageFile);
        setEditingPoiImageFile(null);
      }
      setEditingPoi(null);
      if (trackerMap) loadTrackerMapPOIs(trackerMap.id);

    }
  };

  const updateEvent = async (e) => {
    e.preventDefault();
    if (!editingEvent) return;
    const { id, title, description, event_type, latitude, longitude, map_id } = editingEvent;
    const res = await request(`/events/${id}`, {
      method: "PUT",
      body: { title, description, event_type, latitude, longitude, map_id },
    });
    if (res.ok) {
      if (editingEventImageFile) {
        await uploadMarkerImage("events", id, editingEventImageFile);
        setEditingEventImageFile(null);
      }
      setEditingEvent(null);
      refreshEvents();
    }
  };


  // Resources: delete resource
  const deleteResource = async (id) => {
    await request(`/resources/${id}`, { method: "DELETE" });
    refreshResources();
  };

  const uploadResourceImage = async (resourceId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    await request(`/resources/${resourceId}/image`, {
      method: "POST",
      body: fd,
    });
    refreshResources();
  };

  // Users: Load all users (admin only)
  const loadUsers = async () => {
    const response = await request(`/users`, {
    });
    if (response.ok) {
      setUsers(await response.json());
      return;
    }
    setUserManagementError(await readErrorMessage(response, t('admin.loadUsersError')));
  };

  const inviteMember = async (event) => {
    event.preventDefault();
    setUserManagementError("");
    const response = await request(`/users`, {
      method: "POST",
      body: { username: inviteName.trim() },
    });

    if (response.ok) {
      setInviteName("");
      loadUsers();
      return;
    }
    setUserManagementError(await readErrorMessage(response, t("campaigns.inviteError")));
  };

  const updatePermission = async (userId, pageKey, permissionLevel) => {
    const response = await request(`/users/${userId}/permissions/${pageKey}`, {
      method: "PUT",
      body: { permission_level: permissionLevel },
    });

    if (response.ok) {
      const updatedPermission = await response.json();
      setUsers((currentUsers) => currentUsers.map((user) => {
        if (user.id !== userId) {
          return user;
        }

        return {
          ...user,
          permissions: (user.permissions ?? []).map((permission) => (
            permission.page_key === pageKey ? updatedPermission : permission
          )),
        };
      }));

      if (currentUser?.id === userId) {
        const nextPermissions = { ...pagePermissions, [pageKey]: permissionLevel };
        setPagePermissions(nextPermissions);
      }
      return;
    }

    setUserManagementError(await readErrorMessage(response, t('admin.updatePermissionError')));
  };

  const updateCampaignDirector = async (id, director) => {
    setUserManagementError("");
    try {
      await campaignSettings.setDirector(id, director);
      await loadUsers();
    } catch (error) {
      setUserManagementError(error.message);
    }
  };

  const removeMember = async (id) => {
    if (!window.confirm(t("campaigns.removeConfirm"))) return;
    setUserManagementError("");
    const response = await request(`/users/${id}`, { method: "DELETE" });
    if (response.ok) await loadUsers();
    else setUserManagementError(await readErrorMessage(response, t("campaigns.removeError")));
  };

  function searchRows(rows, section, view, open = () => {}) {
    return rows.map((row) => ({
      key: `${section}:${row.id}`, title: row.title ?? row.name, section: t(`nav.${section}`),
      open: () => { open(row); navigate(view); },
    }));
  }
  function openRecord(view, prefix, record) {
    setSearchFor(view)("");
    setEntityAnchor({ view, id: `${prefix}-${record.id}` });
  }
  const diaryLinks = searchRows(diaryEntries, "chronicle", "chronicle", (row) => setRequestedDiary({ id: row.id }));
  const searchEntries = [
    ...diaryLinks,
    ...searchRows(characters, "characters", "characters", loadCharacterDetails),
    ...searchRows(organizations, "organizations", "organizations", (row) => {
      setSelectedOrg(row);
      openRecord("organizations", "organization_id", row);
    }),
    ...searchRows(allies, "npcs", "npcs", (row) => openRecord("npcs", "npc_id", row)),
    ...searchRows(creatures, "bestiary", "bestiary", (row) => openRecord("bestiary", "creature_id", row)),
    ...searchRows(maps, "locations", "tracker", (row) => {
      setTrackerMap(row);
      setTrackerMarkerDraft(null);
      setPlacingMarker(false);
      loadTrackerMapPOIs(row.id);
    }),
  ];
  const notices = diaryLinks.slice(0, 5);

  const createActions = [
    { action: "characters", view: "characters", label: t("characters.create"), group: t("nav.characters"), allowed: hasPagePermission("characters", "edit") },
    { action: "npc", view: "npcs", label: t("admin.addNPC"), group: t("nav.locations"), allowed: hasPagePermission("npcs", "edit") },
    { action: "org", view: "organizations", label: t("admin.addOrg"), group: t("nav.locations"), allowed: hasPagePermission("organizations", "edit") },
    { action: "creature", view: "bestiary", label: t("admin.addCreature"), group: t("nav.locations"), allowed: hasPagePermission("bestiary", "edit") },
    { action: "encounter", view: "encounters", label: "Nuevo encuentro", group: "Campaña", allowed: campaign?.is_director && hasPagePermission("tracker") },
    { action: "session", view: "chronicle", label: "Nueva sesión", group: "Campaña", allowed: campaign?.is_director && hasPagePermission("tracker") },
    { action: "quest", view: "chronicle", label: "Nueva misión", group: "Campaña", allowed: (campaign?.is_director || commentAuthors.length > 0) && hasPagePermission("tracker") },
    { action: "diary", view: "chronicle", label: "Nueva entrada", group: "Campaña", allowed: (campaign?.is_director || commentAuthors.length > 0) && hasPagePermission("tracker") },
    { action: "calendarEvent", view: "calendar", label: "Nuevo acontecimiento", group: "Campaña", allowed: campaign?.is_director && hasPagePermission("tracker") },
    { action: "rumor", view: "investigation", label: "Anotar rumor", group: "Campaña", allowed: (campaign?.is_director || commentAuthors.length > 0) && hasPagePermission("tracker") },
    { action: "document", view: "correspondence", label: "Redactar documento", group: "Campaña", allowed: (campaign?.is_director || commentAuthors.length > 0) && hasPagePermission("tracker") },
    { action: "shop", view: "merchants", label: "Crear tienda", group: t("nav.inventory"), allowed: campaign?.is_director && hasPagePermission("tracker") },
    { action: "marker", view: "tracker", label: t("shell.addLocation"), group: t("nav.locations"), allowed: trackerMap && hasPagePermission("tracker","edit") },
  ].filter(({ allowed }) => allowed);

  return (
    <CreationIntent.Provider value={createIntent ? { action: createIntent, acknowledge: () => setCreateIntent(null) } : null}>
    <AppShell theme={campaign?.theme} accent={campaign?.accent} page={activeView}
      sidebar={isAuthenticated ? <CampaignNavigation activeView={activeView} navigate={navigate} permitted={hasPagePermission} /> : null}
      header={<AppHeader campaign={campaign} emblem={images[campaign?.emblem_path]} cover={images[campaign?.cover_path]}
        selector={campaign && <CampaignSelector campaign={campaign} campaigns={campaigns} isSuperadmin={isSuperadmin} />}
        user={currentUser?.username} entries={searchEntries} notices={notices} createActions={createActions}
        onCreate={({ action, view }) => {
          if (action === "marker") setPlacingMarker(true);
          else setCreateIntent(action);
          if (action === "characters") setSelectedCharacter(null);
          navigate(view);
        }}
        preferences={<LanguagePicker />} logout={logout}
        authActions={["login", "register"].map((view) => <button key={view} type="button"
          aria-current={activeView === view ? "page" : undefined} onClick={() => navigate(view)}>{t(`nav.${view}`)}</button>)} />}>
      {operationError && <p className="error" role="alert">{operationError}</p>}
      {(pending > 0 || (isAuthenticated && !currentUser && !operationError)) &&
        <p role="status">{t("common.loading")}</p>}

      {/* LOGIN VIEW */}
      {activeView === "login" && !isAuthenticated ? (
        <section className="auth-layout">
          <article className="card">
            <h1>{t('auth.login')}</h1>
            <form onSubmit={login} className="form">
              <input
                type="email"
                autoComplete="email"
                value={loginData.email}
                onChange={(event) => setLoginData((old) => ({ ...old, email: event.target.value }))}
                aria-label={t("auth.email")} placeholder={t("auth.email")}
                required
              />
              <input
                type="password"
                value={loginData.password}
                onChange={(event) => setLoginData((old) => ({ ...old, password: event.target.value }))}
                placeholder={t('auth.password')}
                required
              />
              <button type="submit" disabled={authBusy}>{t('auth.login')}</button>
            </form>
            {registerNotice && <p role="status">{registerNotice}</p>}
            {loginError ? <p className="error">{loginError}</p> : null}
            <p>
              <small>
                {t('auth.noAccount')}{" "}
                <button type="button" onClick={() => navigate("register")} style={{ background: "none", border: "none", color: "var(--ink-mid)", textDecoration: "underline", cursor: "pointer" }}>
                  {t('auth.registerHere')}
                </button>
              </small>
            </p>
          </article>
        </section>
      ) : null}

      {/* REGISTER VIEW */}
      {activeView === "register" && !isAuthenticated ? (
        <section className="auth-layout">
          <article className="card">
            <h1>{t('auth.register')}</h1>
            <form onSubmit={register} className="form">
              <input
                value={registerData.username}
                onChange={(event) => setRegisterData((old) => ({ ...old, username: event.target.value }))}
                placeholder={t('auth.usernamePlaceholder')}
                minLength={3}
                required
              />
              <input
                type="email"
                value={registerData.email}
                onChange={(event) => setRegisterData((old) => ({ ...old, email: event.target.value }))}
                aria-label={t("auth.email")} placeholder={t("auth.email")}
                required
              />
              <input
                type="password"
                value={registerData.password}
                onChange={(event) => setRegisterData((old) => ({ ...old, password: event.target.value }))}
                placeholder={t('auth.passwordPlaceholder')}
                minLength={8}
                required
              />
              <input
                type="password"
                value={registerData.confirmPassword}
                onChange={(event) => setRegisterData((old) => ({ ...old, confirmPassword: event.target.value }))}
                placeholder={t('auth.confirmPassword')}
                required
              />
              <button type="submit" disabled={authBusy}>{t('auth.register')}</button>
            </form>
            {registerError ? <p className="error">{registerError}</p> : null}
            <p>
              <small>
                {t('auth.hasAccount')}{" "}
                <button type="button" onClick={() => navigate("login")} style={{ background: "none", border: "none", color: "var(--ink-mid)", textDecoration: "underline", cursor: "pointer" }}>
                  {t('auth.loginHere')}
                </button>
              </small>
            </p>
          </article>
        </section>
      ) : null}

      {activeView === "home" && isAuthenticated && hasPagePermission("tracker") && (
        <Dashboard director={campaign?.is_director} characters={commentAuthors} navigate={navigate}
          views={views.filter((view) => view !== "characters" || hasPagePermission("characters"))} />
      )}

      {activeView === "calendar" && isAuthenticated && hasPagePermission("tracker") &&
        <HarptosCalendar director={campaign?.is_director} characters={characters} />}
      {activeView === "encounters" && isAuthenticated && hasPagePermission("tracker") &&
        <Encounters director={campaign?.is_director} characters={characters} creatures={creatures} npcs={allies} />}
      {activeView === "investigation" && campaign && hasPagePermission("tracker") && (
        <Investigation director={campaign.is_director} authors={commentAuthors} characters={characters} userId={userId} />
      )}

      {activeView === "correspondence" && isAuthenticated && hasPagePermission("tracker") && (
        <Correspondence director={campaign?.is_director} authors={commentAuthors} userId={userId}
          characters={campaign?.is_director ? characters : [...commentAuthors, ...companions]} />
      )}

      {/* Campaign atlas */}
      {activeView === "tracker" && canManageAdmin && manageMapsOpen && (
        <SideDialog title={t("admin.manageMaps")} close={() => setManageMapsOpen(false)}>
              <form onSubmit={uploadMap} className="form">
                <input name="name" placeholder={t('admin.mapName')} required />
                <input name="description" placeholder={t('common.description')} />
                <input name="file" type="file" accept="image/*" required />
                <button type="submit">{t('admin.uploadMapBtn')}</button>
              </form>

              <h3>{t('admin.uploadedMaps')}</h3>
              <ul>
                {maps.map((map) => (
                  <li key={map.id} className="row">
                    <span>
                      <strong>{map.name}</strong> {map.description && `- ${map.description}`}
                    </span>
                    <div style={{ display: "flex", gap: "0.5rem" }}>
                      <button type="button" onClick={() => deleteMap(map.id)}>
                        {t('common.delete')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
        </SideDialog>
      )}

      {activeView === "tracker" && isAuthenticated && (hasPagePermission("tracker") || canManageAdmin) && (
        <section className="atlas-page" id="campaign-map" tabIndex={-1}>
          <PageHeader title={t("shell.atlas")} description="Explora localizaciones, marcadores y rutas del mapa activo."
            actions={<>
              {hasTrackerMap && hasPagePermission("tracker") && <div className="atlas-selector">
                <label htmlFor="atlas-map-select">{t("shell.map")}</label>
                <select id="atlas-map-select" value={trackerMap?.id ?? ""} onChange={(event) => {
                  const map = maps.find(({ id }) => id === Number(event.target.value));
                  setTrackerMap(map);
                  setTrackerMarkerDraft(null);
                  setPlacingMarker(false);
                  if (map) loadTrackerMapPOIs(map.id);
                }}>{maps.map((map) => <option key={map.id} value={map.id}>{map.name}</option>)}</select>
              </div>}
              {trackerMap && hasPagePermission("tracker", "edit") && <button type="button" className="primary-action"
                aria-pressed={placingMarker} onClick={() => setPlacingMarker(!placingMarker)}>
                <MapPin size={17} aria-hidden="true" /> {t("shell.addLocation")}
              </button>}
              {canManageAdmin && <button type="button" onClick={() => setManageMapsOpen(true)}>
                <MapPinned size={17} aria-hidden="true" /> {t("admin.manageMaps")}
              </button>}
            </>} />
          <AtlasDescription key={trackerMap?.id ?? "campaign"}
            description={trackerMap ? trackerMap.description : campaign?.description} />
          {!hasTrackerMap && <div className="atlas-empty"><Map size={30} aria-hidden="true" />
            <h2>{t("tracker.noMapTitle")}</h2><p>{t("tracker.noMapMessage")}</p>
            <p>{canManageAdmin ? t("tracker.noMapAdminHint") : t("tracker.noMapUserHint")}</p>
          </div>}
          {trackerMap && hasPagePermission("tracker") && <Fragment key={`atlas-${trackerMap.id}`}>
            <VisibilityEditor kind="maps" id={trackerMap.id} characters={campaign?.is_director ? characters : null} />
            {placingMarker && <p className="atlas-hint" role="status">{t("tracker.clickToPlace")}</p>}
            <AtlasRoutes mapId={trackerMap.id} places={mapPlaces}
              director={campaign?.is_director} characters={characters}>
              {(selectedRoutes) => (
                <div className="atlas-layout">
                  <AtlasMap mapId={trackerMap.id} linkedPlace={linkedPlace}
                    routes={selectedRoutes}
                    places={mapPlaces}
                    markerDetails={(marker) => <VisibilityEditor key={`${marker.event_type ?? "poi"}:${marker.id}`}
                      kind={marker.event_type ? "map_events" : "points_of_interest"} id={marker.id}
                      characters={campaign?.is_director ? characters : null} />}
                    events={[...events.filter((row) => row.map_id === trackerMap.id), ...mapPlaces]}
                    hiddenTypes={hiddenMarkerTypes} setHiddenTypes={setHiddenMarkerTypes}
                    mapImageUrl={trackerMap.file_path} tempMarker={trackerMarkerDraft}
                    onMapClick={placingMarker && hasPagePermission("tracker", "edit") ? (coords) => {
                      setTrackerMarkerDraft(coords);
                      setTrackerMarkerForm({ title: "", description: "", kind: "poi", poi_type: "location", event_type: "event" });
                      setPlacingMarker(false);
                    } : undefined} />
                  <aside className="atlas-places">
                    <h2>{t("shell.discovered")}</h2>
                    {directoryFilter("tracker", "Buscar localizaciones")}
                    {listedPlaces.length ? <ul>
                      {listedPlaces.map((place) => <li key={place.id}>
                        <button type="button" onClick={() => openAtlasPlace(place)}><MapPin size={16} aria-hidden="true" />
                          <span>{place.title}<small>{t(`tracker.${place.poi_type}`)}</small></span>
                        </button>
                      </li>)}
                    </ul> : <p>{t(mapPlaces.length ? "shell.noMatchingPlaces" : "shell.noPlaces")}</p>}
                  </aside>
                </div>
              )}
            </AtlasRoutes>

                {hasPagePermission("tracker", "edit") && trackerMarkerDraft && (
                  <form onSubmit={submitTrackerMarker} className="form atlas-marker-form">
                    <p style={{ margin: 0 }}><strong>{t('tracker.newMarker')}</strong> {t('tracker.at')} {trackerMarkerDraft.latitude.toFixed(1)}%, {trackerMarkerDraft.longitude.toFixed(1)}%</p>
                    <input
                      value={trackerMarkerForm.title}
                      onChange={(e) => setTrackerMarkerForm((f) => ({ ...f, title: e.target.value }))}
                      placeholder={t('common.title')}
                      required
                    />
                    <input
                      value={trackerMarkerForm.description}
                      onChange={(e) => setTrackerMarkerForm((f) => ({ ...f, description: e.target.value }))}
                      placeholder={t('common.descriptionOptional')}
                    />
                    <select value={trackerMarkerForm.kind} onChange={(e) => setTrackerMarkerForm((f) => ({ ...f, kind: e.target.value }))}>
                      <option value="poi">{t('tracker.poi')}</option>
                      <option value="event">{t('tracker.eventMarker')}</option>
                    </select>
                    {trackerMarkerForm.kind === "poi" ? (
                      <select value={trackerMarkerForm.poi_type} onChange={(e) => setTrackerMarkerForm((f) => ({ ...f, poi_type: e.target.value }))}>
                        <option value="location">{t('tracker.location')}</option>
                        <option value="city">{t('tracker.city')}</option>
                        <option value="dungeon">{t('tracker.dungeon')}</option>
                        <option value="landmark">{t('tracker.landmark')}</option>
                        <option value="quest">{t('tracker.quest')}</option>
                      </select>
                    ) : (
                      <select value={trackerMarkerForm.event_type} onChange={(e) => setTrackerMarkerForm((f) => ({ ...f, event_type: e.target.value }))}>
                        <option value="event">{t('tracker.event')}</option>
                        <option value="quest">{t('tracker.quest')}</option>
                      </select>
                    )}
                    <label style={{ fontSize: "0.9rem" }}>{t('common.imageOptional')}:
                      <input type="file" accept="image/*" style={{ marginLeft: "0.5rem" }} onChange={(e) => setTrackerMarkerImageFile(e.target.files[0] || null)} />
                    </label>
                    <div style={{ display: "flex", gap: "0.5rem" }}>
                      <button type="submit">{t('tracker.addMarker')}</button>
                      <button type="button" onClick={() => setTrackerMarkerDraft(null)}>{t('common.cancel')}</button>
                    </div>
                  </form>
                )}

                {trackerMap && <CampaignComments collection="maps" entryId={trackerMap.id} authors={commentAuthors} />}
                {hasPagePermission("tracker", "edit") && trackerMap && (trackerMapPOIs.length > 0 || events.filter((e) => e.map_id === trackerMap.id).length > 0) && (
                  <details style={{ marginTop: "1rem" }}>
                    <summary style={{ cursor: "pointer", color: "var(--ink-mid)", fontWeight: "bold" }}>{t('tracker.manageMarkers')}</summary>
                    <ul style={{ marginTop: "0.5rem" }}>
                      {trackerMapPOIs.map((poi) => (
                        <li key={`poi-${poi.id}`}>
                          {editingPoi?.id === poi.id ? (
                            <form onSubmit={updatePOI} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                              <input value={editingPoi.title} onChange={(e) => setEditingPoi((p) => ({ ...p, title: e.target.value }))} required style={{ flex: "1 1 120px" }} />
                              <input value={editingPoi.description} onChange={(e) => setEditingPoi((p) => ({ ...p, description: e.target.value }))} placeholder={t('common.description')} style={{ flex: "1 1 120px" }} />
                              <select value={editingPoi.poi_type} onChange={(e) => setEditingPoi((p) => ({ ...p, poi_type: e.target.value }))}>
                                <option value="location">{t('tracker.location')}</option>
                                <option value="city">{t('tracker.city')}</option>
                                <option value="dungeon">{t('tracker.dungeon')}</option>
                                <option value="landmark">{t('tracker.landmark')}</option>
                                <option value="quest">{t('tracker.quest')}</option>
                              </select>
                              <label style={{ fontSize: "0.85rem", cursor: "pointer" }}>
                                <ImageIcon size={16} aria-hidden="true" /> {editingPoi.image_path ? t('common.replaceImage') : t('common.addImage')}
                                <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => setEditingPoiImageFile(e.target.files[0] || null)} />
                              </label>
                              {editingPoiImageFile && <small style={{ color: "var(--ink-mid)" }}>{editingPoiImageFile.name}</small>}
                              <button type="submit">{t('common.save')}</button>
                              <button type="button" onClick={() => { setEditingPoi(null); setEditingPoiImageFile(null); }}>{t('common.cancel')}</button>
                            </form>
                          ) : (
                            <div className="row">
                              <span><strong>{poi.title}</strong> ({poi.poi_type}){poi.description && ` — ${poi.description}`}</span>
                              <div style={{ display: "flex", gap: "0.25rem" }}>
                                <button type="button" onClick={() => setEditingPoi({ id: poi.id, title: poi.title, description: poi.description, poi_type: poi.poi_type })}>{t('common.edit')}</button>
                                <button type="button" onClick={() => deleteTrackerPOI(poi.id)}>{t('common.delete')}</button>
                              </div>
                            </div>
                          )}
                        </li>
                      ))}
                      {events.filter((e) => e.map_id === trackerMap.id).map((ev) => (
                        <li key={`ev-${ev.id}`}>
                          {editingEvent?.id === ev.id ? (
                            <form onSubmit={updateEvent} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                              <input value={editingEvent.title} onChange={(e) => setEditingEvent((p) => ({ ...p, title: e.target.value }))} required style={{ flex: "1 1 120px" }} />
                              <input value={editingEvent.description} onChange={(e) => setEditingEvent((p) => ({ ...p, description: e.target.value }))} placeholder={t('common.description')} style={{ flex: "1 1 120px" }} />
                              <select value={editingEvent.event_type} onChange={(e) => setEditingEvent((p) => ({ ...p, event_type: e.target.value }))}>
                                <option value="event">{t('tracker.event')}</option>
                                <option value="quest">{t('tracker.quest')}</option>
                              </select>
                              <label style={{ fontSize: "0.85rem", cursor: "pointer" }}>
                                <ImageIcon size={16} aria-hidden="true" /> {editingEvent.image_path ? t('common.replaceImage') : t('common.addImage')}
                                <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => setEditingEventImageFile(e.target.files[0] || null)} />
                              </label>
                              {editingEventImageFile && <small style={{ color: "var(--ink-mid)" }}>{editingEventImageFile.name}</small>}
                              <button type="submit">{t('common.save')}</button>
                              <button type="button" onClick={() => { setEditingEvent(null); setEditingEventImageFile(null); }}>{t('common.cancel')}</button>
                            </form>
                          ) : (
                            <div className="row">
                              <span><strong>{ev.title}</strong> ({ev.event_type})</span>
                              <div style={{ display: "flex", gap: "0.25rem" }}>
                                <button type="button" onClick={() => setEditingEvent({ id: ev.id, title: ev.title, description: ev.description, event_type: ev.event_type, latitude: ev.latitude, longitude: ev.longitude, map_id: ev.map_id, image_path: ev.image_path })}>{t('common.edit')}</button>
                                <button type="button" onClick={() => deleteEvent(ev.id)}>{t('common.delete')}</button>
                              </div>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
          </Fragment>}
        </section>
      )}

      {activeView === "merchants" && campaign && hasPagePermission("tracker") && (
        <Merchants director={campaign.is_director} traders={hasPagePermission("characters", "edit") ? commentAuthors : []}
          characters={characters} npcs={allies} factions={organizations} />
      )}

      {activeView === "inventory" && isAuthenticated && (canViewGroupInventory || hasPagePermission("characters")) && (
        <section className="inventory-page">
          <PageHeader title={t("nav.inventory")} description="Consulta tus pertenencias o los recursos compartidos del grupo." />
          <div className="inventory-tabs row" role="group" aria-label={t("nav.inventory")}>
            {canViewGroupInventory && <button type="button" aria-pressed={visibleInventoryTab === "group"} onClick={() => setInventoryTab("group")}>{t("nav.inventoryGroup")}</button>}
            {hasPagePermission("characters") && <button type="button" aria-pressed={visibleInventoryTab === "personal"}
              onClick={() => setInventoryTab("personal")}>{t("nav.inventoryPersonal")}</button>}
          </div>
          {visibleInventoryTab === "personal" && hasPagePermission("characters")
            ? <PersonalInventory groupAccess={canViewGroupInventory} characters={commentAuthors} editable={hasPagePermission("characters", "edit")} />
            : <>
              <GroupInventory userId={userId} director={campaign?.is_director} revision={closedSessions}
            characters={campaign?.is_director ? characters : commentAuthors} />
          <Achievements director={campaign?.is_director} groupsOnly />
            </>}
        </section>
      )}

      {activeView === "inventory" && visibleInventoryTab === "group" && isAuthenticated && hasPagePermission("tracker") && (
        <section className="campaign-section inventory-resources">
          <section className="card"><h2>{t('resources.title')}</h2>
            {hasPagePermission("tracker", "edit") && (
              <ActionDialog label={t("resources.add")}>{(close) =>
              <CreationForm onSubmit={submitResource} onSaved={close} error={resourceError}>
                <input
                  value={resourceDraft.name}
                  onChange={(e) => setResourceDraft((old) => ({ ...old, name: e.target.value }))}
                  aria-label={t('resources.namePlaceholder')}
                  placeholder={t('resources.namePlaceholder')}
                  required
                />
                <input
                  type="number"
                  min="0"
                  value={resourceDraft.quantity}
                  onChange={(e) => setResourceDraft((old) => ({ ...old, quantity: e.target.value }))}
                  aria-label={t('resources.quantity')}
                  placeholder={t('resources.quantity')}
                  required
                />
                <input
                  value={resourceDraft.notes}
                  onChange={(e) => setResourceDraft((old) => ({ ...old, notes: e.target.value }))}
                  aria-label={t('common.notes')}
                  placeholder={t('common.notes')}
                />
                <label style={{ fontSize: "0.9rem", cursor: "pointer" }}>
                  {t('common.imageOptionalLabel')}
                  <input type="file" accept="image/*" style={{ marginLeft: "0.5rem" }} onChange={(e) => setResourceImageFile(e.target.files[0] || null)} />
                </label>
                {resourceImageFile && <small style={{ color: "var(--ink-mid)" }}>{resourceImageFile.name}</small>}
                <button type="submit">{t('resources.add')}</button>
              </CreationForm>}</ActionDialog>
            )}
            <EntityGrid>
              {resources.map((item) => (
                <li key={item.id} style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.4rem 0", borderBottom: "1px solid #e8d5b0", flexWrap: "wrap" }}>
                  {item.image_path ? (
                    <img
                      src={item.image_path}
                      alt={item.name}
                      onClick={() => setSelectedResourceImage(item.image_path)}
                      style={{ width: "40px", height: "40px", objectFit: "cover", borderRadius: "4px", cursor: "pointer", border: "2px solid #8b4513" }}
                      title={t('common.clickToView')}
                    />
                  ) : hasPagePermission("tracker", "edit") ? (
                    <label style={{ fontSize: "0.8rem", cursor: "pointer", color: "var(--ink-mid)", whiteSpace: "nowrap" }} title={t('common.addImage')}>
                      <ImageIcon size={16} aria-hidden="true" />
                      <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) uploadResourceImage(item.id, e.target.files[0]); }} />
                    </label>
                  ) : null}
                  <span style={{ flexGrow: 1 }}><strong>{item.name}</strong>: {item.quantity}{item.notes ? ` (${item.notes})` : ""}</span>
                  {hasPagePermission("tracker", "edit") && item.image_path && (
                    <label style={{ fontSize: "0.8rem", cursor: "pointer", color: "var(--ink-mid)" }} title={t('common.replaceImage')}>
                      <RefreshCw size={16} aria-hidden="true" />
                      <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) uploadResourceImage(item.id, e.target.files[0]); }} />
                    </label>
                  )}
                  {hasPagePermission("tracker", "edit") && <button type="button" onClick={() => deleteResource(item.id)}>{t('common.delete')}</button>}
                </li>
              ))}
            </EntityGrid>
          </section>

          {selectedResourceImage && <CharacterLightbox selection={selectedResourceImage} close={() => setSelectedResourceImage(null)} />}

        </section>
      )}

      {activeView === "chronicle" && campaign && hasPagePermission("tracker") && (
        <section className="campaign-section">
          <Chronicle campaignId={campaign.id} requestedDiary={requestedDiary} campaignCover={images[campaign.cover_path]}
            director={campaign.is_director} characters={campaign.is_director ? characters : [...commentAuthors, ...companions]}
            organizations={organizations} allies={allies} creatures={creatures} onClose={() => {
              setClosedSessions((count) => count + 1);
              refreshAllies();
            }}
            openEntity={(field, entry) => {
              const views = { npc_id: "npcs", creature_id: "bestiary", organization_id: "organizations", place_id: "tracker" };
              const view = views[field];
              if (field === "organization_id") setSelectedOrg(entry);
              if (field === "place_id") {
                const map = maps.find(({ id }) => id === entry.map_id);
                if (map) {
                  setTrackerMap(map);
                  openAtlasPlace(entry);
                  loadTrackerMapPOIs(map.id);
                }
              }
              setEntityAnchor({ id: field === "place_id" ? "campaign-map" : `${field}-${entry.id}`, view });
              navigate(view);
            }}
            authors={commentAuthors} userId={userId}
            legacy={(search, sessions) => <CollaborativeDiary entries={diaryEntries} search={search} sessions={sessions}
              authors={commentAuthors} director={campaign.is_director} userId={userId} api={request}
              refresh={refreshDiaryEntries} />} />
        </section>
      )}

      {/* CHARACTERS VIEW */}
      {activeView === "characters" && isAuthenticated && hasPagePermission("characters", "view") ? (
        <section className="character-page">
          <article className="character-directory">
            {!selectedCharacter && <PageHeader title={t("characters.title")} description="Consulta las fichas y los compañeros de campaña." />}
            {!selectedCharacter ? (
              <>
                {hasPagePermission("characters", "edit") && (
                  <ActionDialog action="characters" label={t("characters.create")}>
                    {(close) => <CreationForm onSubmit={submitCharacter} onSaved={close} error={characterError}>
                    <input
                      value={characterDraft.name}
                      onChange={(e) => setCharacterDraft((old) => ({ ...old, name: e.target.value }))}
                      placeholder={t('characters.namePlaceholder')}
                      required
                    />
                    <input
                      value={characterDraft.character_class}
                      onChange={(e) => setCharacterDraft((old) => ({ ...old, character_class: e.target.value }))}
                      placeholder={t('characters.class')}
                    />
                    <input
                      type="number"
                      min="1"
                      max="20"
                      value={characterDraft.level}
                      onChange={(e) => setCharacterDraft((old) => ({ ...old, level: Number(e.target.value) }))}
                      placeholder={t('characters.level')}
                    />
                    <input
                      value={characterDraft.race}
                      onChange={(e) => setCharacterDraft((old) => ({ ...old, race: e.target.value }))}
                      placeholder={t('characters.race')}
                    />
                    <select
                      value={characterDraft.organization_id ?? ""}
                      onChange={(e) => setCharacterDraft((old) => ({ ...old, organization_id: e.target.value ? Number(e.target.value) : null }))}
                    >
                      <option value="">{t('characters.noOrg')}</option>
                      {organizations.map((org) => (
                        <option key={org.id} value={org.id}>{org.name}</option>
                      ))}
                    </select>
                    <label style={{ fontSize: "0.9rem", cursor: "pointer" }}>
                      <ImageIcon size={16} aria-hidden="true" /> {characterImageFile ? characterImageFile.name : t('characters.addPortrait')}
                      <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => setCharacterImageFile(e.target.files[0] || null)} />
                    </label>
                    <details className="character-sheet-panel">
                      <summary>{t("characterSheet.optionalDetails")}</summary>
                      <SheetFields draft={characterDraft}
                        onChange={(field, value) => setCharacterDraft((current) => ({ ...current, [field]: value }))} />
                    </details>
                    <button type="submit">{t('characters.create')}</button>
                    </CreationForm>}
                  </ActionDialog>
                )}
                {hasPagePermission("characters", "edit") && characterError ? <p className="error">{characterError}</p> : null}

            {directoryFilter("characters", "Buscar personajes")}
                <h3>{t(currentUser?.is_admin ? 'characters.allCharacters' : 'characters.yourCharacters')}</h3>
                <EntityGrid className="character-roster directory-grid">
                  {characters.filter((row) => matchesSearch(searchFor("characters"), row.name, row.race, row.character_class)).map((char) => (
                    <li key={char.id} className="character-roster-item">
                      {char.image_path ? (
                        <img
                          src={char.image_path}
                          alt={char.name}
                          onClick={() => setSelectedCharacterImage(char.image_path)} tabIndex={0} role="button" onKeyDown={(event) => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); setSelectedCharacterImage(char.image_path); } }}
                          style={{ width: "48px", height: "48px", objectFit: "cover", borderRadius: "50%", cursor: "pointer", border: "2px solid #8b4513", flexShrink: 0 }}
                          title={t('common.clickToView')}
                        />
                      ) : (
                        <span style={{ fontSize: "2rem", flexShrink: 0 }}>{char.emoji || <CircleUser aria-hidden="true" />}</span>
                      )}
                      <span className="character-roster-summary">
                        {char.image_path && char.emoji && <span aria-hidden="true">{char.emoji} </span>}
                        <strong>{char.name}</strong><span>{t('characters.lvl')} {char.level} {char.race} {char.character_class}</span>
                        {currentUser?.is_admin && char.owner?.username && (
                          <small> · {t('characters.owner', { name: char.owner.username })}</small>
                        )}
                        {char.organization_id && organizations.find((o) => o.id === char.organization_id) && (
                          <span style={{ marginLeft: "0.5rem", fontSize: "0.8rem", background: "var(--ink-mid)", color: "#fff", borderRadius: "4px", padding: "1px 6px" }}>
                            {organizations.find((o) => o.id === char.organization_id).name}
                          </span>
                        )}
                      </span>
                      <div className="row">
                        <button type="button" onClick={() => loadCharacterDetails(char)}>
                          {t('common.view')}
                        </button>
                        {char.sheet_file_path && (
                          <a href={char.sheet_file_path} target="_blank" rel="noreferrer">
                            <button type="button">{t('characters.sheet')}</button>
                          </a>
                        )}
                        {char.user_id === currentUser?.id && hasPagePermission("characters", "edit") && (
                          <button type="button" onClick={() => deleteCharacter(char.id)}>
                            {t('common.delete')}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </EntityGrid>
                {!currentUser?.is_admin && (
                  <section className="character-sheet-panel">
                    <div className="character-section-heading">
                      <h4>{t("characterSheet.companions")}</h4>
                    </div>
                    {companions.length ? (
                      <EntityGrid className="character-companion-grid">
                        {companions.filter((row) => matchesSearch(searchFor("characters"), row.name, row.race, row.character_class)).map((companion) => (
                          <li key={companion.id}>
                            {companion.image_path ? <button type="button" className="character-thumb" onClick={() => setSelectedCharacterImage(companion.image_path)}>
                              <img src={companion.image_path} alt={companion.name} />
                            </button> : <span className="character-companion-emoji" aria-hidden="true">{companion.emoji || <CircleUser aria-hidden="true" />}</span>}
                            <div>
                              <strong>{companion.name}</strong>
                              <span>{[companion.race, companion.character_class, `${t("characters.lvl")} ${companion.level}`].filter(Boolean).join(" · ")}</span>
                              <small>{t("characters.owner", { name: companion.owner_name })}</small>
                              <button type="button" onClick={() => loadCharacterDetails(companion)}>{t("common.view")} · {companion.name}</button>
                            </div>
                          </li>
                        ))}
                      </EntityGrid>
                    ) : <p className="character-sheet-empty">{t("characterSheet.noCompanions")}</p>}
                  </section>
                )}
              </>
            ) : (
              <div className="character-detail-layout">
                <button type="button" onClick={() => setSelectedCharacter(null)}>
                  {t('characters.back')}
                </button>
                <div className="character-profile-header">
                  <div style={{ flexShrink: 0 }}>
                    {selectedCharacter.image_path ? (
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.25rem" }}>
                        <img
                          src={selectedCharacter.image_path}
                          alt={selectedCharacter.name}
                          onClick={() => setSelectedCharacterImage(selectedCharacter.image_path)} tabIndex={0} role="button" onKeyDown={(event) => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); setSelectedCharacterImage(selectedCharacter.image_path); } }}
                          style={{ width: "96px", height: "96px", objectFit: "cover", borderRadius: "50%", cursor: "pointer", border: "3px solid #8b4513" }}
                          title={t('common.clickToView')}
                        />
                        {canEditSelectedCharacter && (
                          <label style={{ fontSize: "0.8rem", cursor: "pointer", color: "var(--ink-mid)" }} title={t('common.replaceImage')}>
                            {t('common.replace')}
                            <input type="file" accept="image/*" className="character-portrait-file" onChange={(e) => { if (e.target.files[0]) uploadCharacterImage(selectedCharacter.id, e.target.files[0]); }} />
                          </label>
                        )}
                      </div>
                    ) : (
                      canEditSelectedCharacter ? (
                        <label style={{ width: "96px", height: "96px", border: "2px dashed #8b4513", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexDirection: "column", gap: "0.25rem", fontSize: "0.75rem", color: "var(--ink-mid)" }} title={t('characters.addPortraitShort')}>
                          <span className="character-profile-emoji">{selectedCharacter.emoji || <CircleUser aria-hidden="true" />}</span>
                          <span>{t('characters.addPortraitShort')}</span>
                          <input type="file" accept="image/*" className="character-portrait-file" onChange={(e) => { if (e.target.files[0]) uploadCharacterImage(selectedCharacter.id, e.target.files[0]); }} />
                        </label>
                      ) : (
                        <span style={{ width: "96px", height: "96px", borderRadius: "50%", border: "2px solid #ddd", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "2rem" }}>{selectedCharacter.emoji || <CircleUser aria-hidden="true" />}</span>
                      )
                    )}
                  </div>
                  <div>
                    <h2 className="character-profile-name">
                      {selectedCharacter.image_path && selectedCharacter.emoji && <span aria-hidden="true">{selectedCharacter.emoji} </span>}
                      {selectedCharacter.name}
                    </h2>
                    <ul className="character-profile-stats">
                      {[`${t("characters.lvl")} ${selectedCharacter.level}`, selectedCharacter.race, selectedCharacter.character_class]
                        .filter(Boolean).map((stat, index) => <li key={index}>{stat}</li>)}
                    </ul>
                    {currentUser?.is_admin && selectedCharacter.owner?.username && (
                      <p className="character-profile-owner">{t('characters.owner', { name: selectedCharacter.owner.username })}</p>
                    )}
                    {selectedCharacter.organization_id && organizations.find((o) => o.id === selectedCharacter.organization_id) && (
                      <span style={{ fontSize: "0.85rem", background: "var(--ink-mid)", color: "#fff", borderRadius: "4px", padding: "2px 8px", display: "inline-block", marginBottom: "0.5rem" }}>
                        <Castle aria-hidden="true" /> {organizations.find((o) => o.id === selectedCharacter.organization_id).name}
                      </span>
                    )}
                    {canEditSelectedCharacter && <button type="button" className="character-edit-action"
                      onClick={() => setEditingCharacter(true)}>{t("characterSheet.edit")}</button>}
                  </div>
                </div>

                <div className="character-sections" role="group" aria-label={t("characterSheet.title")}>
                  {["summary", "abilities", ...(ownsSelectedCharacter ? ["inventory"] : []), "story", "images",
                    ...((ownsSelectedCharacter || campaign?.is_director) && hasPagePermission("organizations") ? ["reputation"] : [])].map((section) =>
                    <button type="button" key={section} aria-pressed={characterSection === section}
                      onClick={() => setCharacterSection(section)}>{t(`characterSheet.sections.${section}`)}</button>)}
                </div>
                <CharacterSheet key={selectedCharacter.id} character={selectedCharacter} editable={canEditSelectedCharacter}
                  section={characterSection} editing={editingCharacter} onEditingChange={setEditingCharacter}
                  organizations={organizations} onSave={(draft) => saveCharacterSheet(selectedCharacter.id, draft)} />

                {characterSection === "summary" && <>
                  <Achievements key={`achievements-${selectedCharacter.id}`} characterId={selectedCharacter.id}
                    director={campaign?.is_director} characters={[selectedCharacter]} />
                  <CampaignComments key={`comments-${selectedCharacter.id}`} collection="characters"
                    entryId={selectedCharacter.id} authors={commentAuthors} />
                </>}
                {characterSection === "reputation" && <IndividualReputation characterId={selectedCharacter.id}
                  organizations={organizations} director={campaign?.is_director} onChanged={refreshReputation}
                  onOpen={(row) => { setSelectedOrg(row); navigate("organizations"); openRecord("organizations", "organization_id", row); }} />}
                {characterSection === "images" && <>
                  <ImageGallery key={`gallery-${selectedCharacter.id}`} path={`/characters/${selectedCharacter.id}/gallery`}
                    editable={canEditSelectedCharacter || campaign?.is_director} manageVisibility api={request} onView={setSelectedCharacterImage} />
                  {canEditSelectedCharacter && <section className="character-sheet-panel">
                    {selectedCharacter.image_path && <button type="button" onClick={async () => {
                      if (!window.confirm(t("characterSheet.confirmRemoveImage"))) return;
                      const response = await request(`/characters/${selectedCharacter.id}/image`, { method: "DELETE" });
                      if (response.ok) await refreshCharacters();
                    }}>{t("characterSheet.removePortrait")}</button>}
                    <h4>{t('characters.uploadSheet')}</h4>
                    <input type="file" accept=".pdf,.png,.jpg,.jpeg"
                      onChange={(e) => e.target.files[0] && uploadCharacterSheet(selectedCharacter.id, e.target.files[0])} />
                    {selectedCharacter.sheet_file_path && <a href={selectedCharacter.sheet_file_path} target="_blank" rel="noreferrer">{t("characters.sheet")}</a>}
                  </section>}
                </>}
                {characterSection === "inventory" && ownsSelectedCharacter &&
                  <CharacterInventory key={selectedCharacter.id} character={selectedCharacter} groupAccess={canViewGroupInventory} editable={canEditSelectedCharacter} />}

                {characterSection === "story" && (ownsSelectedCharacter || currentUser?.is_admin) && <section className="character-sheet-panel">
                  <h4>{t('characters.diary')}</h4>
                  {canEditSelectedCharacter && (
                    <ActionDialog label={t("diary.add")}>
                      {(close) => <CreationForm onSubmit={addCharacterDiaryEntry} onSaved={close}>
                    <input
                      value={charDiaryDraft.title}
                      onChange={(e) => setCharDiaryDraft((old) => ({ ...old, title: e.target.value }))}
                      placeholder={t('diary.entryTitle')}
                      required
                    />
                    <textarea
                      value={charDiaryDraft.content}
                      onChange={(e) => setCharDiaryDraft((old) => ({ ...old, content: e.target.value }))}
                      placeholder={t('characters.diaryPlaceholder')}
                      rows={4}
                      required
                    />
                    <button type="submit">{t('diary.add')}</button>
                    </CreationForm>}
                      </ActionDialog>
                  )}
                  {characterDiary.loading ? (
                    <p role="status" className="character-sheet-empty">{t("common.loading")}</p>
                  ) : characterDiary.failed ? (
                    <button type="button" onClick={() => loadCharacterDetails(selectedCharacter)}>{t("characterSheet.retryDiary")}</button>
                  ) : characterDiary.entries.length === 0 ? (
                    <p className="character-sheet-empty">{t("characterSheet.noDiaryEntries")}</p>
                  ) : (
                    <ul className="character-diary-entries">
                      {characterDiary.entries.map((entry) => (
                        <li key={entry.id}>
                          <strong>{entry.title}</strong>
                          <p>{entry.content}</p>
                          <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleDateString(lang)}</time>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>}
              </div>
            )}
          </article>
        </section>
      ) : null}

      {/* BESTIARY VIEW */}
      {activeView === "bestiary" && hasPagePermission("bestiary") ? (
        <section className="bestiary-page">
          <article className="bestiary-directory">
            <PageHeader title={t("bestiary.title")} description="Consulta estadísticas y perfiles de criaturas." actions={hasPagePermission("bestiary", "edit") && (
              <ActionDialog action="creature" label={t("admin.addCreature")}>
                {(close) => <CreationForm onSubmit={submitCreature} onSaved={close} error={creatureError}>
                  <input
                    value={creatureDraft.name}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, name: e.target.value }))}
                    placeholder={t('admin.creatureName')}
                    required
                  />
                  <details><summary>Estadísticas y detalles</summary>
                  <input
                    value={creatureDraft.creature_type}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, creature_type: e.target.value }))}
                    placeholder={t('admin.creatureTypePlaceholder')}
                  />
                  <input
                    value={creatureDraft.challenge_rating}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, challenge_rating: e.target.value }))}
                    placeholder={t('admin.challengeRating')}
                  />
                  <input
                    type="number"
                    value={creatureDraft.armor_class}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, armor_class: Number(e.target.value) }))}
                    placeholder={t('admin.armorClass')}
                  />
                  <input
                    value={creatureDraft.hit_points}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, hit_points: e.target.value }))}
                    placeholder={t('admin.hitPoints')}
                  />
                  <input
                    value={creatureDraft.speed}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, speed: e.target.value }))}
                    placeholder={t('admin.speedPlaceholder')}
                  />
                  <textarea
                    value={creatureDraft.abilities}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, abilities: e.target.value }))}
                    placeholder={t('admin.abilities')}
                    rows={2}
                  />
                  <textarea
                    value={creatureDraft.weaknesses}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, weaknesses: e.target.value }))}
                    placeholder={t('admin.weaknesses')}
                    rows={2}
                  />
                  <textarea
                    value={creatureDraft.resistances}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, resistances: e.target.value }))}
                    placeholder={t('admin.resistances')}
                    rows={2}
                  />
                  <textarea
                    value={creatureDraft.immunities}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, immunities: e.target.value }))}
                    placeholder={t('admin.immunities')}
                    rows={2}
                  />
                  <textarea
                    value={creatureDraft.notes}
                    onChange={(e) => setCreatureDraft((old) => ({ ...old, notes: e.target.value }))}
                    placeholder={t('common.notes')}
                    rows={3}
                  />
                  <label style={{ fontSize: "0.9rem", cursor: "pointer" }}>
                    {t('common.imageOptionalLabel')}
                    <input type="file" accept="image/*" style={{ marginLeft: "0.5rem" }} onChange={(e) => setCreatureImageFile(e.target.files[0] || null)} />
                  </label>
                  {creatureImageFile && <small style={{ color: "var(--ink-mid)" }}>{creatureImageFile.name}</small>}
                  <EntryPrivacy collection="creatures" draft={creatureDraft} setDraft={setCreatureDraft} />
                  </details>
                  <button type="submit">{t('admin.addCreature')}</button>
                </CreationForm>}
              </ActionDialog>
            )} />
            {directoryFilter("bestiary", "Buscar criaturas")}
            <h3>{t('bestiary.encountered')}</h3>
            {!creatures.some((row) => matchesSearch(searchFor("bestiary"), row.name, row.creature_type, row.challenge_rating)) && <EmptyState>No hay criaturas que coincidan.</EmptyState>}
            <EntityGrid className="statblock-list directory-grid">
              {creatures.filter((row) => matchesSearch(searchFor("bestiary"), row.name, row.creature_type, row.challenge_rating)).map((creature) => (
                <EntityCard key={creature.id} id={`creature_id-${creature.id}`} tabIndex={-1}>
                  {creature.image_path ? (
                    <img
                      src={creature.image_path}
                      alt={creature.name}
                      onClick={() => setSelectedCreatureImage(creature.image_path)}
                      style={{ width: "64px", height: "64px", objectFit: "cover", borderRadius: "4px", cursor: "pointer", border: "2px solid #8b4513", flexShrink: 0 }}
                      title={t('common.clickToView')}
                    />
                  ) : hasPagePermission("bestiary", "edit") ? (
                    <label style={{ width: "64px", height: "64px", border: "2px dashed #8b4513", borderRadius: "4px", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0, fontSize: "1.8rem" }} title={t('common.addImage')}>
                      <Skull aria-hidden="true" />
                      <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) uploadCreatureImage(creature.id, e.target.files[0]); }} />
                    </label>
                  ) : (
                    <span style={{ fontSize: "2rem", flexShrink: 0 }}><Skull aria-hidden="true" /></span>
                  )}
                  <div className="campaign-entry-content">
                    <div className="row">
                      <h2>{creature.name}</h2>
                      <ActionMenu label="Acciones">
                        {hasPagePermission("bestiary", "edit") && creature.image_path && (
                          <label style={{ fontSize: "0.8rem", cursor: "pointer" }} title={t('common.replaceImage')}>
                            <RefreshCw size={16} aria-hidden="true" />
                            <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) uploadCreatureImage(creature.id, e.target.files[0]); }} />
                          </label>
                        )}
                        {hasPagePermission("bestiary", "edit") && (
                          <button type="button" onClick={() => deleteCreature(creature.id)}>{t('common.delete')}</button>
                        )}
                      </ActionMenu>
                    </div>
                    <dl className="creature-statistics">
                      {[
                        [t("bestiary.type"), creature.creature_type],
                        [t("admin.challengeRating"), creature.challenge_rating],
                        [t("admin.armorClass"), creature.armor_class],
                        [t("admin.hitPoints"), creature.hit_points],
                        [t("admin.speedPlaceholder"), creature.speed],
                      ].filter(([, value]) => value !== null && value !== undefined && value !== "").map(([label, value]) => (
                        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                      ))}
                    </dl>
                    <details className="entity-detail"><summary>Ver perfil</summary>
                    {creature.abilities && <p><strong>{t('bestiary.abilities')}</strong> {creature.abilities}</p>}
                    {creature.weaknesses && <p><strong>{t('bestiary.weaknesses')}</strong> {creature.weaknesses}</p>}
                    {creature.resistances && <p><strong>{t('bestiary.resistances')}</strong> {creature.resistances}</p>}
                    {creature.immunities && <p><strong>{t('bestiary.immunities')}</strong> {creature.immunities}</p>}
                    {creature.notes && <p><strong>{t('bestiary.notesLabel')}</strong> {creature.notes}</p>}
                    <CampaignEntryTools visibilityCharacters={campaign?.is_director ? characters : null} collection="creatures" entry={creature}
                      editable={hasPagePermission("bestiary", "edit")} api={request}
                      refresh={refreshCreatures} onView={setSelectedCreatureImage} />
                    <CampaignComments collection="creatures" entryId={creature.id} authors={commentAuthors} />
                    </details>
                  </div>
                </EntityCard>
              ))}
            </EntityGrid>
          </article>
        </section>
      ) : null}

      {selectedCreatureImage && <CharacterLightbox selection={selectedCreatureImage} close={() => setSelectedCreatureImage(null)} />}

      {selectedCharacterImage && <CharacterLightbox selection={selectedCharacterImage} close={() => setSelectedCharacterImage(null)} />}

      {/* ORGANIZATIONS VIEW */}
      {activeView === "organizations" && hasPagePermission("organizations") ? (
        <section className="organization-page">
          <div className="organization-directory">
            <PageHeader title={t("organizations.title")} description="Consulta afiliaciones, miembros y reputación." actions={hasPagePermission("organizations", "edit") && (
              <ActionDialog action="org" label={t("admin.addOrg")}>
                {(close) => <CreationForm onSubmit={submitOrganization} onSaved={close} error={orgError}>
                  <input
                    value={orgDraft.name}
                    onChange={(e) => setOrgDraft((d) => ({ ...d, name: e.target.value }))}
                    placeholder={t('admin.orgNamePlaceholder')}
                    required
                  />
                  <input
                    value={orgDraft.description}
                    onChange={(e) => setOrgDraft((d) => ({ ...d, description: e.target.value }))}
                    placeholder={t('common.descriptionOptional')}
                  />
                  <label style={{ fontSize: "0.9rem", cursor: "pointer" }}>
                    <ImageIcon size={16} aria-hidden="true" /> {orgImageFile ? orgImageFile.name : t('common.addImageOptional')}
                    <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => setOrgImageFile(e.target.files[0] || null)} />
                  </label>
                  <EntryPrivacy collection="organizations" draft={orgDraft} setDraft={setOrgDraft} />
                  <button type="submit">{t('admin.addOrgBtn')}</button>
                </CreationForm>}
              </ActionDialog>
            )} />

            {organizations.length === 0 && (
              <p style={{ textAlign: "center", marginTop: "1rem" }}>{t('organizations.empty')}</p>
            )}

            {directoryFilter("organizations", "Buscar organizaciones")}
            <div className="organization-grid">
              {organizations.filter((row) => matchesSearch(searchFor("organizations"), row.name, row.description)).map((org) => {
                const isSelected = selectedOrg?.id === org.id;
                return (
                  <div
                    key={org.id}
                    className="organization-tile"
                    data-active={isSelected}
                  >
                    <div className="organization-emblem">
                      {org.image_path ? (
                        <img src={org.image_path} alt={org.name} className="organization-emblem-image" />
                      ) : (
                        <span style={{ fontSize: "3rem" }}><Castle aria-hidden="true" /></span>
                      )}
                    </div>
                    <div style={{ padding: "0.6rem 0.75rem" }}>
                      <button className="organization-open" type="button" aria-expanded={isSelected}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedOrg(isSelected ? null : org);
                        }}>{org.name}</button>
                      {org.description && <p className="card-meta">{org.description.length > 160 ? `${org.description.slice(0, 157)}…` : org.description}</p>}

                      {hasPagePermission("organizations", "edit") && (
                        <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.5rem" }} onClick={(e) => e.stopPropagation()}>
                          <label style={{ fontSize: "0.78rem", cursor: "pointer" }} title={t('common.replaceImage')}>
                            {t('common.imageLabel')}
                            <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) uploadOrganizationImage(org.id, e.target.files[0]); }} />
                          </label>
                          <button type="button" onClick={() => deleteOrganization(org.id)} style={{ fontSize: "0.78rem", padding: "2px 6px" }}>{t('common.delete')}</button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {selectedOrg && (
              <div key={selectedOrg.id} id={`organization_id-${selectedOrg.id}`} tabIndex={-1} className="organization-profile">
                <div className="organization-profile-heading">
                  {selectedOrg.image_path && (
                    <img
                      src={selectedOrg.image_path}
                      alt={selectedOrg.name}
                      onClick={(e) => { e.stopPropagation(); setSelectedOrgImage(selectedOrg.image_path); }}
                      style={{ width: "64px", height: "64px", objectFit: "cover", borderRadius: "6px", cursor: "zoom-in", border: "2px solid var(--gold-dark)", flexShrink: 0 }}
                    />
                  )}
                  <div style={{ flexGrow: 1 }}>
                    <h3 style={{ margin: 0, fontFamily: "'Cinzel', serif", color: "var(--sienna-dark)" }}>{selectedOrg.name}</h3>
                    {selectedOrg.description && <p style={{ margin: "0.2rem 0 0", color: "var(--ink-mid)", fontSize: "0.9rem" }}>{selectedOrg.description}</p>}
                  </div>
                  <button type="button" onClick={() => setSelectedOrg(null)} style={{ background: "none", border: "none", fontSize: "1.2rem", cursor: "pointer", color: "var(--sienna)" }}>✕</button>
                </div>
                <div style={{ padding: "1rem" }}>
                  <CampaignEntryTools visibilityCharacters={campaign?.is_director ? characters : null} collection="organizations" entry={selectedOrg}
                    editable={hasPagePermission("organizations", "edit")} api={request}
                    refresh={refreshOrganizations} onView={setSelectedOrgImage} />
                  <CampaignComments collection="organizations" entryId={selectedOrg.id} authors={commentAuthors} />
                  <OrganizationMembers organization={selectedOrg} director={campaign?.is_director}
                    allies={allies} characters={characters} companions={companions}
                    onChanged={() => Promise.all([refreshAllies(), refreshCharacters()])}
                    onOpen={(member) => {
                      if (member.kind === "npc") {
                        navigate("npcs");
                        openRecord("npcs", "npc_id", member);
                      } else {
                        loadCharacterDetails(member);
                        navigate("characters");
                      }
                    }} />
                  <Reputation organizationId={selectedOrg.id} director={campaign?.is_director} weight={selectedOrg.reputation_weight}
                    revision={reputationRevision} onWeightChange={refreshOrganizations} />
                  <IndividualReputation organizationId={selectedOrg.id} director={campaign?.is_director}
                    characters={campaign?.is_director ? characters : commentAuthors} onChanged={refreshReputation}
                    onOpen={(row) => { loadCharacterDetails(row); navigate("characters"); }} />
                </div>
              </div>
            )}
          </div>

          {selectedOrgImage && <CharacterLightbox selection={selectedOrgImage} close={() => setSelectedOrgImage(null)} />}
        </section>
      ) : null}

      {/* NPCS VIEW */}
      {activeView === "npcs" && hasPagePermission("npcs") ? (
        <section className="npc-page">
          <article className="npc-directory">
            <PageHeader title={t("npcs.title")} description="Consulta sus afiliaciones, relaciones y localizaciones." actions={hasPagePermission("npcs", "edit") && (
              <ActionDialog action="npc" label={t("admin.addNPC")}>
                {(close) => <CreationForm onSubmit={submitAlly} onSaved={close} error={allyError}>
                  <input
                    value={allyDraft.name}
                    onChange={(e) => setAllyDraft((old) => ({ ...old, name: e.target.value }))}
                    placeholder={t('common.name')}
                    required
                  />
                  <input
                    value={allyDraft.role}
                    onChange={(e) => setAllyDraft((old) => ({ ...old, role: e.target.value }))}
                    placeholder={t('admin.rolePlaceholder')}
                  />
                  <input
                    value={allyDraft.location}
                    onChange={(e) => setAllyDraft((old) => ({ ...old, location: e.target.value }))}
                    placeholder={t('admin.locationPlaceholder')}
                  />
                  <RelatedSelect label={t("nav.organizations")} options={organizations}
                    selected={allyDraft.organization_id} empty={t("admin.noOrgOption")}
                    onSelect={(organization_id) => setAllyDraft((old) => ({ ...old, organization_id }))}
                    create={hasPagePermission("organizations","edit") ? async (name) => {
                      const response = await request("/organizations",{ method: "POST", body: { name } });
                      if (!response.ok) throw new Error(await readErrorMessage(response,t("organizations.createError")));
                      const organization = await response.json();
                      refreshOrganizations();
                      return organization;
                    } : null} />
                  <details><summary>Detalles del PNJ</summary>
                  <textarea
                    value={allyDraft.relationship}
                    onChange={(e) => setAllyDraft((old) => ({ ...old, relationship: e.target.value }))}
                    placeholder={t('admin.relationshipPlaceholder')}
                    rows={2}
                  />
                  <textarea
                    value={allyDraft.notes}
                    onChange={(e) => setAllyDraft((old) => ({ ...old, notes: e.target.value }))}
                    placeholder={t('common.notes')}
                    rows={3}
                  />
                  <label style={{ fontSize: "0.9rem", cursor: "pointer" }}>
                    <ImageIcon size={16} aria-hidden="true" /> {allyImageFile ? allyImageFile.name : t('admin.portraitOptional')}
                    <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => setAllyImageFile(e.target.files[0] || null)} />
                  </label>
                  <EntryPrivacy collection="allies" draft={allyDraft} setDraft={setAllyDraft} />
                  </details>
                  <button type="submit">{t('admin.addNPCBtn')}</button>
                </CreationForm>}
              </ActionDialog>
            )} />

            <h3>{t('npcs.known')}</h3>
            {directoryFilter("npcs", "Buscar PNJ")}
            {!allies.some((row) => matchesSearch(searchFor("npcs"), row.name, row.role, row.location, organizations.find(({ id }) => id === row.organization_id)?.name)) && <EmptyState>No hay PNJ que coincidan.</EmptyState>}
            <EntityGrid className="portrait-list directory-grid">
              {allies.filter((row) => matchesSearch(searchFor("npcs"), row.name, row.role, row.location, organizations.find(({ id }) => id === row.organization_id)?.name)).map((ally) => {
                const org = organizations.find((o) => o.id === ally.organization_id);
                return (
                  <EntityCard key={ally.id} id={`npc_id-${ally.id}`} tabIndex={-1}>
                    {ally.image_path ? (
                      <img
                        src={ally.image_path}
                        alt={ally.name}
                        onClick={() => setSelectedAllyImage(ally.image_path)}
                        className="npc-portrait"
                        title={t('common.clickToView')}
                      />
                     ) : hasPagePermission("npcs", "edit") ? (
                      <label className="npc-portrait" title={t('npcs.addPortrait')}>
                        <CircleUser aria-hidden="true" />
                        <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) uploadAllyImage(ally.id, e.target.files[0]); }} />
                      </label>
                    ) : (
                      <span className="npc-portrait"><CircleUser aria-hidden="true" /></span>
                    )}
                    <div className="campaign-entry-content">
                      <div className="row">
                        <div>
                          <h2>{ally.name}</h2>
                          {org && (
                            <button type="button" className="text-action"
                              onClick={() => { navigate("organizations"); setSelectedOrg(org); }}
                              style={{ marginLeft: "0.5rem", fontSize: "0.85rem", color: "var(--ink-mid)", cursor: "pointer", textDecoration: "underline" }}
                              title={t('npcs.goToOrg')}
                            >{org.name}</button>
                          )}
                          {ally.alignment === "allied" && <StatusBadge tone="positive">{t('npcs.allied')}</StatusBadge>}
                          {ally.alignment === "foe" && <StatusBadge tone="negative">{t('npcs.foe')}</StatusBadge>}
                          {ally.alignment === "neutral" && <StatusBadge tone="neutral">{t('npcs.neutral')}</StatusBadge>}
                        </div>
                        <div style={{ display: "flex", gap: "0.25rem" }}>
                          {hasPagePermission("npcs", "edit") && ally.image_path && (
                            <label style={{ fontSize: "0.8rem", cursor: "pointer" }} title={t('common.replaceImage')}>
                              <RefreshCw size={16} aria-hidden="true" />
                              <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files[0]) uploadAllyImage(ally.id, e.target.files[0]); }} />
                            </label>
                          )}
                          {hasPagePermission("npcs", "edit") && <button type="button" onClick={() => deleteAlly(ally.id)}>{t('common.delete')}</button>}
                        </div>
                      </div>
                      <details className="entity-detail"><summary>Ver perfil</summary>
                      {hasPagePermission("npcs", "edit") && (
                        <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.4rem" }}>
                          <button
                            type="button"
                            onClick={() => setAllyAlignment(ally.id, "allied")}
                            style={{ fontSize: "0.75rem", padding: "2px 8px", background: ally.alignment === "allied" ? "#2d6a2d" : undefined, color: ally.alignment === "allied" ? "#fff" : undefined }}
                          >{t('npcs.allied')}</button>
                          <button
                            type="button"
                            onClick={() => setAllyAlignment(ally.id, "neutral")}
                            style={{ fontSize: "0.75rem", padding: "2px 8px", background: ally.alignment === "neutral" ? "#555" : undefined, color: ally.alignment === "neutral" ? "#fff" : undefined }}
                          >{t('npcs.neutral')}</button>
                          <button
                            type="button"
                            onClick={() => setAllyAlignment(ally.id, "foe")}
                            style={{ fontSize: "0.75rem", padding: "2px 8px", background: ally.alignment === "foe" ? "#8b1a1a" : undefined, color: ally.alignment === "foe" ? "#fff" : undefined }}
                          >{t('npcs.foe')}</button>
                        </div>
                      )}
                      {ally.role && <p style={{ margin: "0.2rem 0 0" }}><strong>{t('npcs.roleLabel')}</strong> {ally.role}</p>}
                      {ally.location && <p style={{ margin: "0.2rem 0 0" }}><strong>{t('npcs.locationLabel')}</strong> {ally.location}</p>}
                      {ally.relationship && <p style={{ margin: "0.2rem 0 0" }}><strong>{t('npcs.relationshipLabel')}</strong> {ally.relationship}</p>}
                      {ally.notes && <p style={{ margin: "0.2rem 0 0" }}><strong>{t('npcs.notesLabel')}</strong> {ally.notes}</p>}
                      <CampaignEntryTools visibilityCharacters={campaign?.is_director ? characters : null} collection="allies" entry={ally} organizations={organizations}
                        editable={hasPagePermission("npcs", "edit")} api={request}
                        refresh={refreshAllies} onView={setSelectedAllyImage} />
                      <CampaignComments collection="allies" entryId={ally.id} authors={commentAuthors} />
                      </details>
                    </div>
                  </EntityCard>
                );
              })}
            </EntityGrid>
          </article>
        </section>
      ) : null}

      {selectedAllyImage && <CharacterLightbox selection={selectedAllyImage} close={() => setSelectedAllyImage(null)} />}

      {/* ADMIN VIEW (/admin) */}
      {activeView === "admin" && isAuthenticated && hasPagePermission("admin", "admin") ? (
        <section className="admin-page">
          <PageHeader title={t("nav.admin")} description="Identidad de campaña, invitaciones y permisos." />
          <nav className="admin-tabs" aria-label={t("nav.admin")}>
            {campaign?.is_director && <button type="button" aria-pressed={adminSection !== "users"}
              onClick={() => setAdminSection("appearance")}>Campaña e invitaciones</button>}
            <button type="button" aria-pressed={adminSection === "users" || !campaign?.is_director}
              onClick={() => setAdminSection("users")}>{t("admin.userManagement")}</button>
          </nav>
          {campaign?.is_director && adminSection !== "users" && (
            <CampaignAppearance campaign={campaign} images={images} onSaved={onSaved} />
          )}
          {(adminSection === "users" || !campaign?.is_director) && <article className="admin-directory">
            <h2>{t("admin.userManagement")}</h2>
            {isSuperadmin && <p>{t("campaigns.superadmin")}</p>}
            <ActionDialog label={t("campaigns.invite")}><form onSubmit={inviteMember} className="form">
              <label>{t("campaigns.inviteLabel")}
                <input value={inviteName} onChange={(event) => setInviteName(event.target.value)}
                  aria-label={t("auth.username")} placeholder={t("auth.username")} required />
              </label>
              <button type="submit" disabled={!inviteName.trim()}>{t("campaigns.invite")}</button>
            </form></ActionDialog>
            <button type="button" onClick={loadUsers} style={{ marginBottom: "1rem" }}>
              {t('admin.refreshUsers')}
            </button>
            {users.length > 0 && (
              <DataTable label={t("admin.userManagement")}>
                  <thead>
                    <tr>
                      <th>{t('auth.username')}</th>
                      {PAGE_KEYS.map((pageKey) => (
                        <th key={pageKey}>{t(`admin.pageNames.${pageKey}`)}</th>
                      ))}
                      <th>{t("campaigns.membership")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => {
                      const permissionMap = Object.fromEntries((user.permissions ?? []).map((item) => [item.page_key, item.permission_level]));

                      return (
                        <tr key={user.id}>
                          <td>
                            <strong>{user.username}</strong>
                            {user.id === currentUser?.id ? <span style={{ marginLeft: "0.5rem", color: "var(--ink-mid)" }}>{t('admin.currentUser')}</span> : null}
                          </td>
                          {PAGE_KEYS.map((pageKey) => {
                            const permissionLocked = user.is_admin || (user.id === currentUser?.id && pageKey === "admin");
                            return (
                              <td key={pageKey}>
                                <select aria-label={`${user.username} · ${t(`admin.pageNames.${pageKey}`)}`}
                                  value={permissionMap[pageKey] ?? "none"}
                                  disabled={permissionLocked}
                                  onChange={(event) => updatePermission(user.id, pageKey, event.target.value)}
                                >
                                  {PERMISSION_OPTIONS.map((option) => (
                                    <option key={option} value={option}>{t(`admin.permissionLevels.${option}`)}</option>
                                  ))}
                                </select>
                              </td>
                            );
                          })}
                          <td>
                            {isSuperadmin && user.id !== currentUser?.id ? (
                              <label>
                                <input type="checkbox" checked={user.is_admin}
                                  onChange={(event) => updateCampaignDirector(user.id, event.target.checked)} />
                                {t("campaigns.director")}
                              </label>
                            ) : user.is_admin && t("campaigns.director")}
                            {!user.is_admin && user.id !== currentUser?.id && (
                              <button type="button" onClick={() => removeMember(user.id)}>{t("campaigns.removeMember")}</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
              </DataTable>
            )}
            {users.length === 0 && <p><small>{t('admin.loadUsersHint')}</small></p>}
            {userManagementError ? <p className="error">{userManagementError}</p> : null}
          </article>}
        </section>
      ) : activeView === "admin" && !isAuthenticated ? (
        <section className="grid">
          <article className="card">
            <h2>{t('admin.loginRequired')}</h2>
            <p>{t('admin.loginRequiredMsg')}</p>
            <button type="button" onClick={() => navigate("login")} style={{ marginTop: "1rem" }}>
              {t('admin.goToLogin')}
            </button>
          </article>
        </section>
      ) : activeView === "admin" && isAuthenticated && !hasPagePermission("admin", "admin") ? (
        <section className="grid">
          <article className="card">
            <h2>{t('admin.accessDenied')}</h2>
            <p>{t('admin.accessDeniedMsg')}</p>
          </article>
        </section>
      ) : null}
    </AppShell>
    </CreationIntent.Provider>
  );
}

export default App;
