import InviteLanding from "./invite-landing";

export const metadata = {
  title: "Undangan Grup • Chat WarungFT",
  description: "Undangan bergabung ke grup komunitas turnamen Chat WarungFT.",
};

export default async function InvitePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <InviteLanding code={code} />;
}
