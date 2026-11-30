"use client";
// The workout builder as the plan editor opens it on one of its workouts. Its own module, so the builder and its
// styles load only when a plan workout's steps are edited.
import "@/app/(app)/calendar/training.css";
export { WorkoutBuilder as default } from "./WorkoutBuilder";
