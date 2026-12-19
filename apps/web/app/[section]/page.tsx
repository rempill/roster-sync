import { notFound } from "next/navigation";
import Home from "../page";

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!["discover", "my-team", "schedule", "requests", "profile"].includes(section)) notFound();
  return <Home/>;
}
