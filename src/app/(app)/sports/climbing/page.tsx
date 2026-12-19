"use client";
import { SportScreen } from "@/components/sports/SportScreen";
import { tx } from "@/lib/i18n";
import "../sports.css";

export default function ClimbingPage() {
  return <SportScreen family="climb" name={tx("sport", "Climbing")} />;
}
