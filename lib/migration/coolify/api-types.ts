export interface CoolifyProject {
  uuid: string;
  name?: string | null;
  description?: string | null;
}

export interface CoolifyEnvironment {
  id: number;
  uuid?: string | null;
  name?: string | null;
  project_id?: number | null;
}

interface CoolifyServerSettings {
  is_reachable?: boolean | null;
  is_usable?: boolean | null;
  is_swarm_manager?: boolean | null;
  is_swarm_worker?: boolean | null;
  is_build_server?: boolean | null;
  wildcard_domain?: string | null;
}

export interface CoolifyServer {
  id?: number | null;
  uuid: string;
  name?: string | null;
  ip?: string | null;
  port?: number | null;
  settings?: CoolifyServerSettings | null;
}

export interface CoolifyServerResource {
  uuid: string;
  name?: string | null;
  type?: string | null;
  status?: string | null;
}

interface CoolifyApplicationSettings {
  is_static?: boolean | null;
  is_spa?: boolean | null;
  is_force_https_enabled?: boolean | null;
  is_preview_deployments_enabled?: boolean | null;
  is_raw_compose_deployment_enabled?: boolean | null;
  is_stripprefix_enabled?: boolean | null;
  [key: string]: unknown;
}

export interface CoolifyApplication {
  uuid: string;
  name?: string | null;
  description?: string | null;
  environment_id?: number | null;
  status?: string | null;
  fqdn?: string | null;
  build_pack?: string | null;
  git_repository?: string | null;
  git_branch?: string | null;
  git_full_url?: string | null;
  source_type?: string | null;
  source?: { html_url?: string | null; api_url?: string | null } | null;
  docker_registry_image_name?: string | null;
  docker_registry_image_tag?: string | null;
  static_image?: string | null;
  install_command?: string | null;
  build_command?: string | null;
  start_command?: string | null;
  ports_exposes?: string | null;
  ports_mappings?: string | null;
  base_directory?: string | null;
  publish_directory?: string | null;
  dockerfile?: string | null;
  dockerfile_location?: string | null;
  dockerfile_target_build?: string | null;
  docker_compose?: string | null;
  docker_compose_raw?: string | null;
  docker_compose_domains?: string | null;
  docker_compose_location?: string | null;
  custom_labels?: string | null;
  custom_docker_run_options?: string | null;
  custom_network_aliases?: string | null;
  custom_nginx_configuration?: string | null;
  pre_deployment_command?: string | null;
  pre_deployment_command_container?: string | null;
  post_deployment_command?: string | null;
  post_deployment_command_container?: string | null;
  watch_paths?: string | null;
  redirect?: string | null;
  limits_memory?: string | null;
  limits_memory_reservation?: string | null;
  limits_memory_swap?: string | null;
  limits_cpus?: string | null;
  limits_cpuset?: string | null;
  health_check_enabled?: boolean | null;
  health_check_path?: string | null;
  health_check_port?: string | null;
  health_check_host?: string | null;
  health_check_method?: string | null;
  health_check_scheme?: string | null;
  health_check_return_code?: number | null;
  health_check_response_text?: string | null;
  health_check_interval?: number | null;
  health_check_timeout?: number | null;
  health_check_retries?: number | null;
  health_check_start_period?: number | null;
  health_check_type?: string | null;
  health_check_command?: string | null;
  is_http_basic_auth_enabled?: boolean | null;
  http_basic_auth_username?: string | null;
  http_basic_auth_password?: string | null;
  settings?: CoolifyApplicationSettings | null;
}

export interface CoolifyService {
  uuid: string;
  name?: string | null;
  description?: string | null;
  environment_id?: number | null;
  server_id?: number | null;
  status?: string | null;
  docker_compose?: string | null;
  docker_compose_raw?: string | null;
  service_type?: string | null;
}

export interface CoolifyDatabase {
  uuid: string;
  name?: string | null;
  description?: string | null;
  environment_id?: number | null;
  status?: string | null;
  database_type?: string | null;
  type?: string | null;
  image?: string | null;
  is_public?: boolean | null;
  public_port?: number | null;
  limits_memory?: string | null;
  limits_memory_reservation?: string | null;
  limits_cpus?: string | null;
  init_scripts?: unknown;
  [field: string]: unknown;
}

export interface CoolifyEnv {
  key?: string | null;
  value?: string | null;
  real_value?: string | null;
  is_literal?: boolean | null;
  is_multiline?: boolean | null;
  is_shown_once?: boolean | null;
  is_preview?: boolean | null;
  is_runtime?: boolean | null;
  is_buildtime?: boolean | null;
  is_shared?: boolean | null;
}

interface CoolifyStorage {
  uuid?: string | null;
  name?: string | null;
  mount_path?: string | null;
  host_path?: string | null;
  fs_path?: string | null;
  container_id?: string | null;
  is_directory?: boolean | null;
  content?: string | null;
}

export interface CoolifyStorages {
  persistent_storages?: CoolifyStorage[] | null;
  file_storages?: CoolifyStorage[] | null;
}

export interface CoolifyScheduledTask {
  uuid: string;
  name?: string | null;
  command?: string | null;
  frequency?: string | null;
  container?: string | null;
  timeout?: number | null;
  enabled?: boolean | null;
}

export interface CoolifyS3Storage {
  id?: number | null;
  uuid: string;
  name?: string | null;
  description?: string | null;
  region?: string | null;
  bucket?: string | null;
  endpoint?: string | null;
  key?: string | null;
  secret?: string | null;
}

export interface CoolifyDatabaseBackup {
  uuid?: string | null;
  database_type?: string | null;
  enabled?: boolean | null;
  frequency?: string | null;
  save_s3?: boolean | null;
  s3_storage_id?: number | null;
  database_backup_retention_amount_s3?: number | null;
}

export interface CoolifyTeam {
  id?: number | null;
  name?: string | null;
  description?: string | null;
}

export interface CoolifyUser {
  id?: number | null;
  name?: string | null;
  email?: string | null;
  pivot?: { role?: string | null } | null;
  role?: string | null;
}
