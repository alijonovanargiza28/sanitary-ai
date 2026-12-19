'use client';
import { Container, Typography } from '@mui/material';
import { IncidentConsole } from '../../components/incident-console';
import { useLocale } from '../../components/locale-provider';
export default function IncidentsPage(){const {locale}=useLocale();return <Container maxWidth="lg" sx={{py:4}}><Typography variant="overline" color="primary">SANITARI / INCIDENTS</Typography><Typography variant="h4">{locale==='en'?'Incident history':'사고 이력'}</Typography><IncidentConsole/></Container>;}
