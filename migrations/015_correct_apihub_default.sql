update ai_provider_settings
set llm_base_url = 'https://apihub.chem-cloud.cn/v1',
    llm_model = 'deepseek-v4.1-flash',
    llm_api_key = null,
    updated_at = now()
where id = 'global'
  and rtrim(llm_base_url, '/') = 'https://www.apihub.ink/v1'
  and llm_model = 'deepseek-flash'
  and nullif(btrim(llm_api_key), '') is null;

update ai_provider_settings
set llm_base_url = 'https://apihub.chem-cloud.cn/v1',
    llm_model = case when llm_model = 'deepseek-flash' then 'deepseek-v4.1-flash' else llm_model end,
    updated_at = now()
where id = 'global'
  and rtrim(llm_base_url, '/') in (
    'https://apihub.chem-cloud.cn',
    'https://apihub.chem-cloud.cn/v1',
    'https://apihub.chem-cloud.cn/v1/chat/completions'
  )
  and (llm_base_url <> 'https://apihub.chem-cloud.cn/v1' or llm_model = 'deepseek-flash');
