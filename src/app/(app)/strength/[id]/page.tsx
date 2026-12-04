"use client";
// One gym workout on its own page: the phone's, or one read from Hevy. Opened from the Strength table. One the watch
// recorded too opens as its activity, which is the same page with heart rate, rests and muscles.
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ExerciseList, WorkoutHero } from "@/components/strength/WorkoutParts";
import { useLoaded } from "@/data/core";
import { useHevy } from "@/data/hevy";
import { loadGymWorkout, type GymWorkoutDetail } from "@/data/strength";
import { clock, thousands } from "@/lib/format";
import { t } from "@/lib/i18n";
import { weightIn, weightUnit } from "@/lib/units";
import "../strength.css";

export default function GymWorkoutPage() {
  const { id } = useParams<{ id: string }>();
  const key = decodeURIComponent(id);
  // A Hevy sync that lands while the page is open (an edit, a warm-up switch) is shown.
  const hevy = useHevy();
  const loaded = useLoaded(() => loadGymWorkout(key), `${key}:${hevy.revision}`);
  if (loaded.status === "loading") return <main className="page sg-page"><div className="skeleton" style={{ minHeight: 420 }} /></main>;
  if (loaded.status === "error") return <main className="page sg-page"><p className="notice" role="alert">{loaded.error.message}</p></main>;
  if (!loaded.data) {
    return (
      <main className="page sg-page">
        <Link href="/strength" className="sg-back">← {t("Strength")}</Link>
        <p className="notice" role="status">{t("This workout isn't here any more.")}</p>
      </main>
    );
  }
  return <WorkoutScreen workout={loaded.data} />;
}

function WorkoutScreen({ workout: w }: { workout: GymWorkoutDetail }) {
  const router = useRouter();
  // A session the watch recorded too has its page with the activity: heart rate, rests, muscles.
  useEffect(() => { if (w.activityId) router.replace(`/activities/${encodeURIComponent(w.activityId)}`); }, [w.activityId, router]);
  if (w.activityId) return <main className="page sg-page"><div className="skeleton" style={{ minHeight: 420 }} /></main>;
  return (
    <main className="page sg-page sg-wo">
      <WorkoutHero
        back={{ href: "/strength", label: t("Strength") }} when={`${w.date} · ${w.startTime}`} tag={w.source === "hevy" ? "Hevy" : undefined}
        name={w.name} records={w.records}
        big={{ value: thousands(Math.round(weightIn(w.liftedKg))), unit: weightUnit(), label: t("Weight lifted") }}
        stats={[
          { label: t("Time"), value: clock(w.seconds) }, { label: t("Sets"), value: thousands(w.sets) },
          { label: t("Reps"), value: thousands(w.reps) }, { label: t("Exercises"), value: thousands(w.exercises.length) },
        ]}
      />
      <h2 className="sg-h2">{t("Exercises")}</h2>
      <ExerciseList exercises={w.exercises} />
    </main>
  );
}
