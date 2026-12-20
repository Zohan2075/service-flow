"use client";

import "leaflet/dist/leaflet.css";

import L from "leaflet";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents, CircleMarker } from "react-leaflet";
import { useEffect, useRef, useState, useMemo } from "react";
import { createPortal } from "react-dom";
import type { InterestedPerson, InterestedPersonStatus } from "@/types/data";
import { toLocalDateKey } from "@/types/data";
import { useStore } from "@/lib/store";
import { cn, copyTextToClipboard } from "@/lib/utils";
import { commentTimestamp, useT } from "@/lib/i18n";
import { buildInterestedPersonShareText } from "@/lib/share";
import toast from "react-hot-toast";
import SegmentedControl from "@/components/ui/SegmentedControl";
import OptionChip from "@/components/ui/OptionChip";
import CopyFeedbackIcon from "@/components/ui/CopyFeedbackIcon";

// Fix Leaflet default marker icon for Next.js/webpack
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "/leaflet/marker-icon-2x.png",
  iconUrl: "/leaflet/marker-icon.png",
  shadowUrl: "/leaflet/marker-shadow.png",
});

interface Props {
  person?: InterestedPerson | null;
  onClose: () => void;
}

const MAX_ADDRESS_HEIGHT = 192;

function MapClickHandler({
  onLocationChange,
}: {
  onLocationChange: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click: (e) => {
      onLocationChange(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function MapController({ onMapReady }: { onMapReady: (map: L.Map) => void }) {
  const map = useMap();
  useEffect(() => {
    onMapReady(map);
    const t = setTimeout(() => map.invalidateSize(), 150);
    return () => clearTimeout(t);
  }, [map, onMapReady]);
  return null;
}

export default function InterestedPersonModal({ person, onClose }: Props) {
  const addInterestedPerson = useStore((s) => s.addInterestedPerson);
  const updateInterestedPerson = useStore((s) => s.updateInterestedPerson);
  const deleteInterestedPerson = useStore((s) => s.deleteInterestedPerson);
  const interestedStatuses = useStore((s) => s.interestedStatuses);
  const language = useStore((s) => s.settings.language);
  const timestampShortcutEnabled = useStore((s) => s.settings.interestedCommentsTimestampShortcutEnabled);
  const timestampFormat = useStore((s) => s.settings.interestedCommentsTimestampFormat);
  const { t } = useT();

  // Build status lookup from customizable config
  const statusOptions = useMemo(() => {
    return interestedStatuses
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((s) => ({ id: s.id, name: s.name, color: s.color, icon: s.icon, specialEnabled: Boolean(s.special_enabled) }));
  }, [interestedStatuses]);

  const getStatusColor = (id: InterestedPersonStatus) =>
    interestedStatuses.find((s) => s.id === id)?.color ?? "#2094f3";

  const isEditing = !!person;

  const [name, setName] = useState(person?.name ?? "");
  const [lastName, setLastName] = useState(person?.last_name ?? "");
  const [gender, setGender] = useState<"male" | "female" | "other">(person?.gender ?? "other");
  const [age, setAge] = useState<string>(
    person?.age != null ? String(person.age) : ""
  );
  const [status, setStatus] = useState<InterestedPersonStatus>(
    person?.status ?? "interested_person"
  );
  const [address, setAddress] = useState(person?.address ?? "");
  const [initialConversationDate, setInitialConversationDate] = useState(
    toLocalDateKey(person?.initial_conversation_date) ?? ""
  );
  const [nextVisitDate, setNextVisitDate] = useState(() => {
    const iso = person?.next_visit_date ?? "";
    if (!iso) return "";
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [nextVisitTime, setNextVisitTime] = useState(() => {
    const iso = person?.next_visit_date ?? "";
    if (!iso) return "";
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  });
  const [nextVisitWeeklyDay, setNextVisitWeeklyDay] = useState<number | null>(
    person?.next_visit_weekly_day ?? null
  );
  const [comments, setComments] = useState(person?.comments ?? "");
  const [completed, setCompleted] = useState(person?.completed ?? false);
  const [special, setSpecial] = useState(person?.is_special ?? false);
  const [lat, setLat] = useState<number | null>(person?.latitude ?? null);
  const [lng, setLng] = useState<number | null>(person?.longitude ?? null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [userLat, setUserLat] = useState<number | null>(null);
  const [userLng, setUserLng] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);

  const specialAvailable = Boolean(
    statusOptions.find((option) => option.id === status)?.specialEnabled
  );

  const markDirty = () => setDirty(true);

  // Localized short weekday names (0=Sun…6=Sat)
  const WEEKDAYS_SHORT = useMemo(
    () =>
      language === "es"
        ? ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]
        : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    [language],
  );

  const mapRef = useRef<L.Map | null>(null);
  const addressRef = useRef<HTMLTextAreaElement>(null);
  const commentsRef = useRef<HTMLTextAreaElement>(null);
  const confirmSaveRef = useRef<HTMLButtonElement>(null);

  // Auto-resize the manual address between a comfortable default and 192px,
  // then let it scroll. Re-runs when the collapsed panel opens so a saved
  // three-line address is never clipped.
  useEffect(() => {
    const el = addressRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(el.scrollHeight, MAX_ADDRESS_HEIGHT);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > MAX_ADDRESS_HEIGHT ? "auto" : "hidden";
  }, [address, showMap]);

  useEffect(() => {
    const el = commentsRef.current;
    if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }
  }, [comments]);

  // Focus the confirmation action when the box opens; Escape closes it
  // without touching the form.
  useEffect(() => {
    if (confirmSave) confirmSaveRef.current?.focus();
  }, [confirmSave]);

  const hasPersonLocation = lat != null && lng != null;
  const hasUserLocation = userLat != null && userLng != null;
  const center: [number, number] = hasUserLocation
    ? [userLat as number, userLng as number]
    : hasPersonLocation
    ? [lat as number, lng as number]
    : [20, -100];
  const zoom = (hasUserLocation || hasPersonLocation) ? 15 : 4;

  const handleMapReady = (map: L.Map) => {
    mapRef.current = map;
  };

  const handleLocationChange = (nextLat: number, nextLng: number) => {
    setLat(nextLat);
    setLng(nextLng);
    markDirty();
  };

  const handleMarkerDragEnd = (e: { target: L.Marker }) => {
    const marker = e.target as L.Marker;
    const pos = marker.getLatLng();
    setLat(pos.lat);
    setLng(pos.lng);
    markDirty();
  };

  const handleMyLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast.error(t("interested.myLocation"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = pos.coords.latitude;
        const nextLng = pos.coords.longitude;
        setUserLat(nextLat);
        setUserLng(nextLng);
        mapRef.current?.setView([nextLat, nextLng], 15);
      },
      (err) => {
        toast.error(err.message);
      }
    );
  };

  const insertCommentTimestamp = () => {
    const textarea = commentsRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart ?? comments.length;
    const end = textarea.selectionEnd ?? start;
    const timestamp = commentTimestamp(new Date(), language, timestampFormat);
    const nextComments = `${comments.slice(0, start)}${timestamp}${comments.slice(end)}`;
    setComments(nextComments);
    markDirty();

    requestAnimationFrame(() => {
      textarea.focus();
      const cursorPosition = start + timestamp.length;
      textarea.setSelectionRange(cursorPosition, cursorPosition);
    });
  };

  const handleCommentsKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      timestampShortcutEnabled &&
      (e.ctrlKey || e.metaKey) &&
      e.shiftKey &&
      e.key.toLowerCase() === "d"
    ) {
      e.preventDefault();
      insertCommentTimestamp();
    }
  };

  const performSave = () => {
    const trimmedName = name.trim();
    const trimmedLastName = lastName.trim();
    if (!trimmedName) {
      toast.error(t("interested.name"));
      setConfirmSave(false);
      return;
    }

    setSaving(true);
    try {
      const data = {
        name: trimmedName,
        last_name: trimmedLastName || "",
        gender,
        age: age.trim() ? Number(age) : null,
        address: address.trim() || null,
        comments: comments.trim() || null,
        latitude: lat,
        longitude: lng,
        initial_conversation_date: toLocalDateKey(initialConversationDate),
        next_visit_date: (() => {
          if (nextVisitDate) {
            return new Date(`${nextVisitDate}T${nextVisitTime || "00:00"}:00`).toISOString();
          }
          // Time-only with weekly day: compute next occurrence starting tomorrow
          if (nextVisitTime && nextVisitWeeklyDay !== null) {
            const now = new Date();
            const target = nextVisitWeeklyDay;
            const next = new Date(now);
            next.setDate(next.getDate() + 1);
            while (next.getDay() !== target) {
              next.setDate(next.getDate() + 1);
            }
            const ds = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
            return new Date(`${ds}T${nextVisitTime}:00`).toISOString();
          }
          return null;
        })(),
        next_visit_weekly_day: nextVisitWeeklyDay,
        status,
        completed,
        is_special: specialAvailable ? special : false,
      };

      if (isEditing && person) {
        updateInterestedPerson(person.id, data);
      } else {
        addInterestedPerson(data);
      }
      setDirty(false);
      setConfirmSave(false);
      toast.success(t("interested.saved"));
      onClose();
    } catch {
      toast.error(t("interested.saved"));
      setConfirmSave(false);
      setSaving(false);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (dirty) {
      setConfirmSave(true);
      return;
    }
    performSave();
  };

  const handleDelete = () => {
    if (!person) return;
    deleteInterestedPerson(person.id);
    toast.success(t("interested.deleted"));
    onClose();
  };

  const handleCopyInfo = async () => {
    if (!person) return;
    const statusName =
      statusOptions.find((s) => s.id === person.status)?.name ?? person.status;
    const text = buildInterestedPersonShareText({
      person,
      statusName,
      language,
      t,
    });
    const ok = await copyTextToClipboard(text);
    if (ok) {
      toast.success(t("interested.copied"));
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1200);
    } else {
      toast.error(t("interested.copyFailed"));
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 bg-black/50 flex items-end md:items-center justify-center z-[60]"
      style={{ top: "var(--app-vv-top, 0px)", height: "var(--app-vv-height, 100dvh)" }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        // Never discard unsaved edits or an open confirmation from an
        // outside click; the user must use Guardar or Cancelar explicitly.
        if (dirty || confirmSave) return;
        onClose();
      }}
    >
      <div className="bg-surface rounded-t-2xl md:rounded-2xl w-full max-w-lg md:mx-4 shadow-2xl max-h-[92dvh] md:max-h-[90dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-4 md:p-6 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-surface">
          <h3 className="text-lg font-bold">
            {isEditing ? t("interested.edit") : t("interested.addNew")}
          </h3>
          <div className="flex items-center gap-1">
            {isEditing && person && (
              <button
                onClick={handleCopyInfo}
                title={t("interested.copyInfo")}
                aria-label={t("interested.copyInfo")}
                className="text-slate-400 hover:text-primary p-2 rounded-lg hover:bg-primary/10"
              >
                <CopyFeedbackIcon copied={copied} />
              </button>
            )}
            <button
              onClick={onClose}
              disabled={dirty || confirmSave}
              aria-label={t("interested.cancel")}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-4 md:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
          {/* Name + Last Name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold mb-1">
                {t("interested.name")} *
              </label>
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  markDirty();
                }}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">
                {t("interested.lastName")}
              </label>
              <input
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value);
                  markDirty();
                }}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>

          {/* Gender */}
          <div>
            <label className="block text-sm font-semibold mb-1">{t("interested.gender")}</label>
            <SegmentedControl
              fullWidth
              value={gender}
              onChange={(v) => {
                setGender(v);
                markDirty();
              }}
              options={(["male", "female", "other"] as const).map((g) => ({
                value: g,
                label: g === "male" ? t("interested.male") : g === "female" ? t("interested.female") : t("interested.unspecified"),
              }))}
            />
          </div>

          {/* Age */}
          <div>
            <label className="block text-sm font-semibold mb-1">{t("interested.age")}</label>
            <input
              type="number"
              min={0}
              value={age}
              onChange={(e) => {
                setAge(e.target.value);
                markDirty();
              }}
              placeholder="0"
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          {/* Status */}
          <div>
            <label className="block text-sm font-semibold mb-1">{t("interested.status")}</label>
            <div className="flex flex-wrap gap-2">
              {statusOptions.map((opt) => (
                <OptionChip
                  key={opt.id}
                  variant="solid"
                  color={opt.color}
                  selected={status === opt.id}
                  onClick={() => {
                    setStatus(opt.id);
                    markDirty();
                  }}
                >
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: status === opt.id ? "#fff" : opt.color }}
                    suppressHydrationWarning
                  />
                  {opt.name}
                </OptionChip>
              ))}
            </div>
            {specialAvailable && (
              <button
                type="button"
                onClick={() => {
                  setSpecial((value) => !value);
                  markDirty();
                }}
                data-special-tag="true"
                aria-pressed={special}
                title={t("interested.specialTag")}
                className={cn(
                  "mt-2 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors",
                  special
                    ? "border-amber-400 bg-gradient-to-r from-amber-100 via-yellow-100 to-amber-200 text-amber-800 shadow-[0_6px_16px_-8px_rgba(217,119,6,0.55)] dark:border-amber-400/50 dark:from-amber-500/25 dark:via-yellow-500/20 dark:to-amber-600/25 dark:text-amber-200"
                    : "border-slate-200 text-slate-500 hover:border-amber-300 hover:text-amber-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-amber-400/40 dark:hover:text-amber-200"
                )}
              >
                <span
                  className="material-symbols-outlined text-sm leading-none"
                  style={special ? { fontVariationSettings: "'FILL' 1" } : undefined}
                  aria-hidden="true"
                >
                  star
                </span>
                {t("interested.specialTag")}
              </button>
            )}
          </div>

          {/* Address & Location (collapsible) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMap(!showMap)}
              className="w-full flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors"
            >
              <span className="material-symbols-outlined text-slate-400 shrink-0">location_on</span>
              <div className="flex-1 min-w-0 text-left">
                <p className="text-sm font-semibold">{t("interested.address")} &amp; {t("interested.location")}</p>
                {address && (
                  <p className="text-xs text-slate-400 truncate">{address}</p>
                )}
              </div>
              <span
                className="material-symbols-outlined text-slate-400 shrink-0 transition-transform duration-200"
                style={{ transform: showMap ? "rotate(180deg)" : "rotate(0deg)" }}
              >
                expand_more
              </span>
            </button>

            {showMap && (
              <div className="px-4 pb-4 space-y-4 border-t border-slate-100 dark:border-slate-800 pt-4">
                {/* Address input */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    {t("interested.manualAddress")}
                  </label>
                  <textarea
                    ref={addressRef}
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      markDirty();
                    }}
                    rows={3}
                    className="w-full min-h-[96px] max-h-48 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary resize-none overflow-y-auto"
                  />
                </div>

                {/* Map */}
                <div>
                  {typeof navigator !== "undefined" && !navigator.onLine ? (
                    <div className="flex items-center justify-center h-[300px] rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <div className="text-center">
                        <span className="material-symbols-outlined text-3xl text-slate-400 mb-2 block">wifi_off</span>
                        <p className="text-sm text-slate-500 font-medium">Map unavailable offline</p>
                        <p className="text-xs text-slate-400 mt-1">Location fields are still editable</p>
                      </div>
                    </div>
                  ) : (
                    <MapContainer
                      center={center}
                      zoom={zoom}
                      style={{ height: "300px", width: "100%" }}
                      className="rounded-xl"
                    >
                      <TileLayer
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                        attribution="&copy; OpenStreetMap contributors"
                      />
                      {hasPersonLocation && (
                        <Marker
                          position={[lat as number, lng as number]}
                          draggable
                          eventHandlers={{ dragend: handleMarkerDragEnd }}
                        />
                      )}
                      {hasUserLocation && (
                        <CircleMarker
                          center={[userLat as number, userLng as number]}
                          radius={8}
                          pathOptions={{
                            color: "#3b82f6",
                            fillColor: "#3b82f6",
                            fillOpacity: 0.5,
                            weight: 3,
                          }}
                        />
                      )}
                      <MapClickHandler onLocationChange={handleLocationChange} />
                      <MapController onMapReady={handleMapReady} />
                    </MapContainer>
                  )}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      {hasPersonLocation && (
                        <p className="text-xs text-slate-500 flex items-center gap-1">
                          <span className="size-2 rounded-full bg-red-500 inline-block shrink-0" />
                          {t("interested.personPin")}: {(lat as number).toFixed(4)}, {(lng as number).toFixed(4)}
                        </p>
                      )}
                      {hasUserLocation && (
                        <p className="text-xs text-blue-500 flex items-center gap-1">
                          <span className="size-2 rounded-full bg-blue-500 inline-block shrink-0" />
                          {t("interested.myLocation")}: {(userLat as number).toFixed(4)}, {(userLng as number).toFixed(4)}
                        </p>
                      )}
                      {!hasPersonLocation && !hasUserLocation && (
                        <p className="text-xs text-slate-400">{t("interested.selectLocation")}</p>
                      )}
                    </div>
                    {typeof navigator !== "undefined" && navigator.onLine && (
                      <button
                        type="button"
                        onClick={handleMyLocation}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300 transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
                      >
                        <span className="material-symbols-outlined text-base">my_location</span>
                        {t("interested.myLocation")}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Initial Conversation Date */}
          <div>
            <label className="block text-sm font-semibold mb-1">
              {t("interested.initialConversation")}
            </label>
            <input
              type="date"
              value={initialConversationDate}
              onChange={(e) => {
                setInitialConversationDate(e.target.value);
                markDirty();
              }}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          {/* Next Visit Date & Time */}
          <div>
            <label className="block text-sm font-semibold mb-1">
              {t("interested.nextVisit")}
            </label>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input
                type="date"
                value={nextVisitDate}
                onChange={(e) => {
                  setNextVisitDate(e.target.value);
                  markDirty();
                }}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <input
                type="time"
                value={nextVisitTime}
                onChange={(e) => {
                  setNextVisitTime(e.target.value);
                  markDirty();
                }}
                className="w-[7.5rem] px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

              {/* Weekly toggle */}
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setNextVisitWeeklyDay(nextVisitWeeklyDay !== null ? null : 0);
                    markDirty();
                  }}
                  className={cn(
                    "flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors",
                    nextVisitWeeklyDay !== null
                      ? "bg-primary text-white border-primary"
                      : "border-slate-200 dark:border-slate-700 text-slate-500 hover:border-primary/50",
                  )}
                >
                  <span className="material-symbols-outlined text-base">
                    {nextVisitWeeklyDay !== null ? "event_repeat" : "repeat"}
                  </span>
                  {t("interested.weekly")}
                </button>

                {nextVisitWeeklyDay !== null && !nextVisitDate && (
                  <p className="mt-1 text-[10px] text-slate-400 px-1">
                    Time will apply to all weekly occurrences
                  </p>
                )}

              {nextVisitWeeklyDay !== null && (
                <div className="mt-2 flex gap-1">
                  {WEEKDAYS_SHORT.map((label, day) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => {
                        setNextVisitWeeklyDay(day);
                        markDirty();
                      }}
                      className={cn(
                        "flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors",
                        nextVisitWeeklyDay === day
                          ? "bg-primary text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-primary/10",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

           {/* Comments */}
           <div>
             <div className="flex items-center justify-between gap-2 mb-1">
               <label htmlFor="interested-comments" className="block text-sm font-semibold">{t("interested.comments")}</label>
               {timestampShortcutEnabled && (
                 <button
                   type="button"
                   onClick={insertCommentTimestamp}
                   title={t("interested.timestampShortcut")}
                   aria-label={`${t("interested.insertTimestamp")} (${t("interested.timestampShortcut")})`}
                   className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary dark:border-slate-700 dark:text-slate-300"
                 >
                   <span className="material-symbols-outlined text-base">event</span>
                   <span>{t("interested.insertTimestamp")}</span>
                 </button>
               )}
             </div>
             <textarea
               id="interested-comments"
               ref={commentsRef}
               value={comments}
               onChange={(e) => {
                  setComments(e.target.value);
                  markDirty();
                }}
               onKeyDown={handleCommentsKeyDown}
               rows={1}
              className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-primary resize-none overflow-hidden"
            />
          </div>

          {/* Completed checkbox */}
          {isEditing && (
            <button
              type="button"
              onClick={() => {
                setCompleted(!completed);
                markDirty();
              }}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-3 rounded-xl border-2 transition-all",
                completed
                  ? "border-green-500 bg-green-50 dark:bg-green-950/20 text-green-700 dark:text-green-300"
                  : "border-slate-200 dark:border-slate-700 text-slate-500 hover:border-green-300 dark:hover:border-green-800"
              )}
            >
              <span className={cn(
                "material-symbols-outlined text-xl",
                completed ? "text-green-500" : "text-slate-400 dark:text-slate-500"
              )}>
                {completed ? "check_circle" : "radio_button_unchecked"}
              </span>
              <span className="text-sm font-semibold">{t("interested.completed")}</span>
            </button>
          )}

          {isEditing && (
            <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 dark:border-red-900/50 px-3 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20"
                >
                  <span className="material-symbols-outlined text-base">delete</span>
                  {t("interested.delete")}
                </button>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-red-500 font-medium text-center">
                    {t("interested.deleteConfirm")}
                  </p>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      {t("interested.cancel")}
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="flex-1 py-2.5 rounded-xl bg-red-500 text-white font-semibold hover:bg-red-600 transition-colors"
                    >
                      {t("interested.delete")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

          <div className="shrink-0 border-t border-slate-100 dark:border-slate-800 bg-surface p-4 md:p-6 pt-3 md:pt-4 pb-[calc(env(safe-area-inset-bottom)_+_1rem)] md:pb-6">
            {confirmSave ? (
              <div
                role="alertdialog"
                aria-label={t("interested.confirmSave")}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setConfirmSave(false);
                  }
                }}
                className="rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30"
              >
                <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
                  {t("interested.confirmSave")}
                </p>
                <p className="mt-0.5 text-xs text-amber-700/80 dark:text-amber-200/70">
                  {t("interested.confirmSaveDesc")}
                </p>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmSave(false)}
                    className="min-h-10 rounded-xl border border-slate-200 bg-surface px-4 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {t("interested.cancel")}
                  </button>
                  <button
                    ref={confirmSaveRef}
                    type="button"
                    onClick={performSave}
                    disabled={saving}
                    className="min-h-10 rounded-xl bg-primary px-4 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    {t("interested.confirmYes")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span
                  className={cn(
                    "text-xs font-semibold text-amber-600 dark:text-amber-400",
                    !dirty && "invisible",
                  )}
                  aria-live="polite"
                >
                  {t("interested.unsavedChanges")}
                </span>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {t("interested.cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-11 rounded-xl bg-primary px-4 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    {t("interested.save")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
