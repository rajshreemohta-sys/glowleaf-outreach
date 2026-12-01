import Dashboard from "./dashboard";
import { serverSettings } from "@/lib/server-settings";

export const dynamic = "force-dynamic";

export default function Home() {
  return <Dashboard view="home" initial={serverSettings()} />;
}
