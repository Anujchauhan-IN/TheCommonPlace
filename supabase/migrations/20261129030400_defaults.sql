begin;
insert into public.site_settings(id,brand,description,appearance,footer_text,suggestions_enabled,reports_enabled) values(1,'The Commonplace','A text-first literary archive of noteworthy passages and substantial readings.','{}','',true,true) on conflict(id) do nothing;
insert into public.homepage_sections(section_key,heading,position,item_count) values ('featured','Featured passage',0,1),('long-reading','A longer reading',1,1),('subject','On a subject',2,2),('author','Author spotlight',3,2),('bookshelf','From the bookshelf',4,2),('recent','Recently added',5,10) on conflict(section_key) do nothing;
insert into public.navigation_items(label,href,position,enabled) values ('Home','/',0,true),('Excerpts','/excerpts',1,true),('Authors','/authors',2,true),('Books','/books',3,true),('Topics','/topics',4,true) on conflict(position) do nothing;
insert into public.pages(slug,title,body) values ('about','About',''),('editorial-policy','Editorial policy',''),('privacy','Privacy',''),('contact','Contact','') on conflict(slug) do nothing;
insert into private.schema_migrations(version, description) values ('20261129030400', 'defaults') on conflict (version) do nothing;

commit;
