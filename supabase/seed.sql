-- Tylko baza na Twoim komputerze: `npx supabase start` wykonuje ten plik raz, zaraz po migracjach.
-- Skrzynkę, kalendarz i publikowanie postów migracje zostawiają wyłączone, a włącza je administrator systemu.
-- Lokalnie włączamy je od razu, żeby po uruchomieniu było widać całą aplikację.
update public.system_feature_flags set enabled = true where feature_key in ('gmail', 'google_calendar', 'social_publish');
