import { Bot, User, type LucideIcon } from "lucide-react";
import type { SubmitterInfo } from "@/lib/api";
import type { TelegramPeerColor } from "@/components/ui/TelegramAvatar";

const PEER_PALETTE: readonly TelegramPeerColor[] = [
  "blue",
  "green",
  "orange",
  "violet",
  "teal",
  "rose",
  "sky",
  "indigo",
  "amber",
];

function hashPeerSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getDeterministicPeerColor(seed?: string | null): TelegramPeerColor {
  const normalized = (seed ?? "").trim().toLowerCase();
  if (!normalized) {
    return "blue";
  }
  return PEER_PALETTE[hashPeerSeed(normalized) % PEER_PALETTE.length];
}

export function getTelegramPeerInitials(name?: string | null): string | undefined {
  const cleaned = (name ?? "").trim().replace(/^@+/, "");
  if (!cleaned) {
    return undefined;
  }

  const parts = cleaned
    .split(/[\s._\-/]+/)
    .map((part) => part.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);

  if (parts.length >= 2) {
    const first = Array.from(parts[0])[0];
    const second = Array.from(parts[1])[0];
    if (first && second) {
      return `${first}${second}`.toUpperCase();
    }
  }

  const chars = Array.from(parts[0] ?? cleaned).filter((ch) =>
    /[\p{L}\p{N}]/u.test(ch),
  );
  return chars[0] ? chars[0].toUpperCase() : undefined;
}

export interface ResolvedMediaPeer {
  color: TelegramPeerColor;
  label?: string;
  icon?: LucideIcon;
}

export function resolveMediaPeer(
  source?: string | null,
  submitter?: SubmitterInfo | null,
): ResolvedMediaPeer {
  const trimmedSource = source?.trim();
  if (trimmedSource) {
    const initials = getTelegramPeerInitials(trimmedSource);
    return {
      color: getDeterministicPeerColor(trimmedSource),
      label: initials,
      icon: initials ? undefined : Bot,
    };
  }

  const submitterSource = submitter?.source?.trim();
  if (submitterSource) {
    const initials = getTelegramPeerInitials(submitterSource);
    return {
      color: getDeterministicPeerColor(submitterSource),
      label: initials,
      icon: initials ? undefined : User,
    };
  }

  if (submitter?.user_id != null) {
    return {
      color: getDeterministicPeerColor(`user:${submitter.user_id}`),
      icon: User,
    };
  }

  return {
    color: "blue",
    icon: Bot,
  };
}
