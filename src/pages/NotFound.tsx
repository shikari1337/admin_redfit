import React from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/erp/EmptyState';
import { Button } from '@/components/ui/button';

/** An address with no page: said plainly, with a way back, never a blank screen. */
const NotFound: React.FC = () => (
  <EmptyState
    title="Page not found"
    description="This address has no page here."
    action={<Button size="sm" asChild><Link to="/">Go to the home page</Link></Button>}
  />
);

export default NotFound;
