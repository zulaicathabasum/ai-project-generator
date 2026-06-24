CREATE DATABASE IF NOT EXISTS ai_project_generator;
USE ai_project_generator;

CREATE TABLE IF NOT EXISTS projects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  skills VARCHAR(255),
  domain VARCHAR(100),
  difficulty VARCHAR(50),
  duration VARCHAR(50),
  generated_idea LONGTEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
