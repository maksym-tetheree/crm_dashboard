import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Dashboard from '@/pages/dashboard';
import Contacts from '@/pages/contacts';
import ContactDetail from '@/pages/contact-detail';
import Goals from '@/pages/goals';
import { Route, Switch, Router as WouterRouter } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';

// Memory-based router: navigation state lives in JS memory, never touches
// window.location. This ensures the widget works inside Zoho's iframe
// regardless of what URL Zoho puts in the address bar or hash.
const { hook: useMemoryLocation } = memoryLocation({ path: '/' });

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      // Keep data fresh for 5 min so navigating between pages doesn't trigger refetches
      staleTime: 5 * 60_000,
    },
  },
});

function Router() {
  return (
    <main className="min-h-screen w-full overflow-auto">
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/contacts" component={Contacts} />
        <Route path="/contacts/:id" component={ContactDetail} />
        <Route path="/deals" component={Contacts} />
        <Route path="/deals/:id" component={ContactDetail} />
        <Route path="/goals" component={Goals} />
        <Route component={NotFound} />
      </Switch>
    </main>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter hook={useMemoryLocation}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
