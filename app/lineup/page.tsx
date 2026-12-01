import type { Metadata } from "next";
import Dashboard from "../dashboard";
import { serverSettings } from "@/lib/server-settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Line-up · Glowleaf Outreach" };

export default function Lineup() {
  return <Dashboard view="lineup" initial={serverSettings()} />;
}
