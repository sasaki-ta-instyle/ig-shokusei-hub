"use client";
/**
 * プロジェクト・タスクのアイコン（表示と選択）。キーの一覧は lib/item-icons.ts。
 * - ItemIcon：キーのアイコンを出す。null・知らないキーは何も出さない
 * - IconPicker：押すと一覧が開き、選ぶと onChange（「なし」で null）。一覧は画面に固定で出す
 *   （モーダルや横スクロールの表の中でも切れないように。入りきらなければボタンの上に出す）
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  Browser, Briefcase, Buildings, CalendarCheck, Camera, ChartLineUp, ChatsCircle, CheckCircle, Code, CurrencyJpy,
  DeviceMobile, Drop, EnvelopeSimple, FileText, Flag, Flask, ForkKnife, Gear, GraduationCap, Handshake, Image,
  InstagramLogo, Lightbulb, MagnifyingGlass, Megaphone, Newspaper, Package, Palette, PencilSimpleLine, PenNib,
  PresentationChart, Prohibit, Rocket, Scales, ShoppingCart, SmileyBlank, Star, Storefront, TShirt, Target, Truck,
  UserPlus, UsersThree, VideoCamera, type Icon,
} from "@phosphor-icons/react";
import { ITEM_ICONS, isItemIcon, itemIconLabel, type ItemIconKey } from "@/lib/item-icons";

const ICONS: Record<ItemIconKey, Icon> = {
  star: Star, flag: Flag, target: Target, rocket: Rocket, lightbulb: Lightbulb, "chart-line-up": ChartLineUp,
  "currency-jpy": CurrencyJpy, briefcase: Briefcase, handshake: Handshake, storefront: Storefront,
  "shopping-cart": ShoppingCart, package: Package, flask: Flask, drop: Drop, "fork-knife": ForkKnife, "t-shirt": TShirt,
  palette: Palette, "pen-nib": PenNib, "pencil-simple-line": PencilSimpleLine, camera: Camera,
  "video-camera": VideoCamera, image: Image, browser: Browser, "device-mobile": DeviceMobile, code: Code,
  megaphone: Megaphone, newspaper: Newspaper, "instagram-logo": InstagramLogo, "envelope-simple": EnvelopeSimple,
  "presentation-chart": PresentationChart, "file-text": FileText, "calendar-check": CalendarCheck,
  "chats-circle": ChatsCircle, "users-three": UsersThree, "user-plus": UserPlus, "graduation-cap": GraduationCap,
  scales: Scales, gear: Gear, "magnifying-glass": MagnifyingGlass, "check-circle": CheckCircle, truck: Truck,
  buildings: Buildings,
};

export function ItemIcon({ icon, size = 16, className }: { icon: string | null | undefined; size?: number; className?: string }) {
  if (!isItemIcon(icon)) return null;
  const C = ICONS[icon];
  return <C size={size} className={className} aria-label={itemIconLabel(icon)} />;
}

export function IconPicker({
  icon,
  onChange,
  size = 16,
  label = "アイコン",
}: {
  icon: string | null;
  onChange: (next: ItemIconKey | null) => void;
  size?: number;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      const p = panel.current;
      if (!b || !p) return;
      const gap = 4;
      const margin = 8;
      const below = b.bottom + gap + p.offsetHeight <= window.innerHeight - margin;
      const top = below ? b.bottom + gap : Math.max(margin, b.top - gap - p.offsetHeight);
      const left = Math.min(Math.max(margin, b.left), window.innerWidth - margin - p.offsetWidth);
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const pick = (next: ItemIconKey | null) => {
    setOpen(false);
    if (next !== icon) onChange(next);
  };
  return (
    <div ref={ref} className="item-icon-picker">
      <button
        ref={button}
        type="button"
        className={`item-icon-button ${isItemIcon(icon) ? "" : "is-empty"}`}
        aria-label={isItemIcon(icon) ? `${label}：${itemIconLabel(icon)}（変える）` : `${label}を選ぶ`}
        aria-expanded={open}
        title={isItemIcon(icon) ? itemIconLabel(icon) : `${label}を選ぶ`}
        onClick={() => {
          setPos({ visibility: "hidden" });
          setOpen((o) => !o);
        }}
      >
        {isItemIcon(icon) ? <ItemIcon icon={icon} size={size} /> : <SmileyBlank size={size} />}
      </button>
      {open ? (
        <div ref={panel} className="item-icon-panel" style={pos} role="listbox" aria-label={`${label}を選ぶ`}>
          <button type="button" role="option" aria-selected={!isItemIcon(icon)} className="item-icon-option" title="なし" onClick={() => pick(null)}>
            <Prohibit size={20} aria-label="なし" />
          </button>
          {ITEM_ICONS.map((i) => (
            <button
              key={i.key}
              type="button"
              role="option"
              aria-selected={icon === i.key}
              className={`item-icon-option ${icon === i.key ? "is-selected" : ""}`}
              title={i.label}
              onClick={() => pick(i.key)}
            >
              <ItemIcon icon={i.key} size={20} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
