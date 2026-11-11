import { CsvImport } from '~/components/intake/csv-import';
import { EndpointsList } from '~/components/intake/endpoints-list';
import { Banner } from '~/components/ui/banner';
import { PageHeader } from '~/components/ui/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs';

export function meta() {
  return [{ title: 'Intake · trails' }];
}

export default function Intake() {
  return (
    <>
      <PageHeader
        title="Intake"
        subtitle="How cases reach trails: provider webhooks and CSV imports. Your own systems can also call the API with a key."
      />
      <Banner variant="info" className="mb-6">
        Systems you control can open a case with{' '}
        <code className="font-mono">POST /api/v1/cases</code> and an API key from Settings. Use the
        endpoints below when a provider sends its own payload.
      </Banner>
      <Tabs defaultValue="webhooks">
        <TabsList label="Intake methods">
          <TabsTrigger value="webhooks">Webhook endpoints</TabsTrigger>
          <TabsTrigger value="csv">CSV import</TabsTrigger>
        </TabsList>
        <TabsContent value="webhooks" className="mt-6">
          <EndpointsList />
        </TabsContent>
        <TabsContent value="csv" className="mt-6">
          <CsvImport />
        </TabsContent>
      </Tabs>
    </>
  );
}
