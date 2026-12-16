"use client";
// A saved workout opened in the builder to change the library copy itself: Save changes writes it, with no day.
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { LoadError, LoadingPage } from "@/components/training/LoadStates";
import { WorkoutBuilder } from "@/components/training/WorkoutBuilder";
import { LinkButton } from "@/components/ui";
import { useLoaded } from "@/data/core";
import { loadWorkoutBuilder } from "@/data/workouts";
import { t } from "@/lib/i18n";
import "../../training.css";

export default function EditSavedWorkoutPage() {
  return (
    <Suspense fallback={<LoadingPage label={t("Workout builder")} />}>
      <EditScreen />
    </Suspense>
  );
}

function EditScreen() {
  const id = useSearchParams().get("id");
  const state = useLoaded(() => (id ? loadWorkoutBuilder({ edit: id }) : Promise.reject(new Error(t("This workout is not in your library any more.")))), id ?? "");

  if (state.status === "loading") return <LoadingPage label={t("Workout builder")} />;
  if (state.status === "error") {
    return <LoadError error={state.error}><LinkButton href="/calendar/library">{t("Back to the Workout Library")}</LinkButton></LoadError>;
  }
  // Keyed by the workout, so opening another one starts the editor afresh.
  return <WorkoutBuilder key={id} initial={state.data} origin={state.origin} />;
}
