import UnsubscribeForm from "./UnsubscribeForm";

export default function UnsubscribePage({ searchParams }: { searchParams: { token?: string } }) {
  return <UnsubscribeForm token={searchParams?.token || ""} />;
}
