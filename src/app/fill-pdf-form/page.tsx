import type { Metadata } from "next";
import { JobLanding, JOBS } from "@/components/tools/JobLanding";

const job = JOBS["fill-pdf-form"];

export const metadata: Metadata = {
  title: job.metaTitle,
  description: job.metaDescription,
};

export default function Page() {
  return <JobLanding job={job} />;
}
