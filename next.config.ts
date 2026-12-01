import type { NextConfig } from "next";
const config: NextConfig = {
  serverExternalPackages: ["pg", "imapflow", "mailparser", "nodemailer"],
};
export default config;
