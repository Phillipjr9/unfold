import type { Metadata } from "next";
import { JobLanding, JOBS } from "@/components/tools/JobLanding";

const job = JOBS["create-fillable-form"];

export const metadata: Metadata = {
  title: job.metaTitle,
  description: job.metaDescription,
};

export default function Page() {
  return <JobLanding job={job} />;
}
