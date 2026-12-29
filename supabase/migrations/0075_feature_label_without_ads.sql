-- Moduł reklam został wycofany; opis funkcji w ofercie pakietów nie może go obiecywać.
update public.system_feature_flags
set description = 'Generator postów z AI'
where feature_key = 'ai_generation' and description = 'Generator postów i reklam z AI';
