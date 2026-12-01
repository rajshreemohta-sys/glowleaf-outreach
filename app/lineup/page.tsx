import type { Metadata } from "next";
import Dashboard from "../dashboard";

export const metadata: Metadata = { title: "Line-up · Glowleaf Outreach" };

export default function Lineup() {
  return <Dashboard view="lineup" />;
}
