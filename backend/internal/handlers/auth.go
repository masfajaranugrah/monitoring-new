package handlers

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"

	"monitoring/internal/config"
	"monitoring/internal/database"
	"monitoring/internal/middleware"
	"monitoring/internal/models"
)

const msQueryTimeout = 5 * time.Second

func ListUsers(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	rows, err := database.Pool.Query(ctx,
		`SELECT id, username, full_name, role, is_active, last_login, created_at
		 FROM users ORDER BY id`)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load users"})
		return
	}
	defer rows.Close()

	users := make([]gin.H, 0)
	for rows.Next() {
		var id int64
		var username, fullName, role string
		var isActive bool
		var lastLogin *time.Time
		var createdAt time.Time
		if err := rows.Scan(&id, &username, &fullName, &role, &isActive, &lastLogin, &createdAt); err != nil {
			continue
		}
		var lastLoginStr string
		if lastLogin != nil {
			lastLoginStr = lastLogin.Format(time.RFC3339)
		}
		users = append(users, gin.H{
			"id":         id,
			"username":   username,
			"full_name":  fullName,
			"role":       role,
			"is_active":  isActive,
			"last_login": lastLoginStr,
			"created_at": createdAt.Format(time.RFC3339),
		})
	}

	c.JSON(http.StatusOK, gin.H{"data": users})
}

func CreateUser(c *gin.Context) {
	var input models.UserCreateInput
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}
	if input.Role == "" {
		input.Role = models.RoleOperator
	}
	if input.Role != models.RoleAdmin && input.Role != models.RoleOperator {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Role must be ADMIN or OPERATOR"})
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to hash password"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	var id int64
	err = database.Pool.QueryRow(ctx,
		`INSERT INTO users (username, password_hash, full_name, role, is_active)
		 VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (username) DO NOTHING
		 RETURNING id`,
		input.Username, string(hash), input.FullName, input.Role, input.IsActive).
		Scan(&id)
	if err == pgx.ErrNoRows {
		c.JSON(http.StatusConflict, gin.H{"error": "Username already exists"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create user"})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": id, "message": "User created successfully"})
}

func SetUserActive(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid user ID"})
		return
	}

	var input struct {
		IsActive bool `json:"is_active"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	if selfID, ok := c.Get("user_id"); ok {
		if sid, ok := selfID.(int64); ok && sid == id && !input.IsActive {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot deactivate your own active session"})
			return
		}
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	if !input.IsActive {
		var targetRole string
		var targetActive bool
		err := database.Pool.QueryRow(ctx,
			`SELECT role::text, is_active FROM users WHERE id = $1`, id).
			Scan(&targetRole, &targetActive)
		if err == pgx.ErrNoRows {
			c.JSON(http.StatusNotFound, gin.H{"error": "User not found"})
			return
		}
		if err == nil && targetRole == string(models.RoleAdmin) && targetActive {
			var adminCount int
			_ = database.Pool.QueryRow(ctx,
				`SELECT COUNT(*) FROM users WHERE role = 'ADMIN' AND is_active = true`).Scan(&adminCount)
			if adminCount <= 1 {
				c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot deactivate: at least one active ADMIN must remain"})
				return
			}
		}
	}

	_, err = database.Pool.Exec(ctx,
		`UPDATE users SET is_active = $1, updated_at = now() WHERE id = $2`,
		input.IsActive, id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update user"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "User status updated"})
}

func UpdateUser(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid user ID"})
		return
	}

	var input struct {
		FullName *string `json:"full_name"`
		Role     *string `json:"role"`
		IsActive *bool   `json:"is_active"`
		Password *string `json:"password"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	var curFullName, curRole string
	var curActive bool
	err = database.Pool.QueryRow(ctx,
		`SELECT full_name, role::text, is_active FROM users WHERE id = $1`, id).
		Scan(&curFullName, &curRole, &curActive)
	if err == pgx.ErrNoRows {
		c.JSON(http.StatusNotFound, gin.H{"error": "User not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load user"})
		return
	}

	nextFullName := curFullName
	if input.FullName != nil {
		nextFullName = *input.FullName
	}
	nextRole := curRole
	if input.Role != nil && *input.Role != "" {
		if *input.Role != string(models.RoleAdmin) && *input.Role != string(models.RoleOperator) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Role must be ADMIN or OPERATOR"})
			return
		}
		nextRole = *input.Role
	}
	nextActive := curActive
	if input.IsActive != nil {
		nextActive = *input.IsActive
	}

	if selfID, ok := c.Get("user_id"); ok {
		if sid, ok := selfID.(int64); ok && sid == id {
			if !nextActive {
				c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot deactivate your own account"})
				return
			}
			if nextRole != string(models.RoleAdmin) {
				c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot demote your own ADMIN role"})
				return
			}
		}
	}

	if curRole == string(models.RoleAdmin) && curActive && (nextRole != string(models.RoleAdmin) || !nextActive) {
		var adminCount int
		_ = database.Pool.QueryRow(ctx,
			`SELECT COUNT(*) FROM users WHERE role = 'ADMIN' AND is_active = true`).Scan(&adminCount)
		if adminCount <= 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "At least one active ADMIN must remain"})
			return
		}
	}

	if input.Password != nil && *input.Password != "" {
		if len(*input.Password) < 8 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Password must be at least 8 characters"})
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(*input.Password), bcrypt.DefaultCost)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to hash password"})
			return
		}
		_, err = database.Pool.Exec(ctx,
			`UPDATE users SET full_name = $1, role = $2, is_active = $3, password_hash = $4, updated_at = now() WHERE id = $5`,
			nextFullName, nextRole, nextActive, string(hash), id)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update user"})
			return
		}
	} else {
		_, err = database.Pool.Exec(ctx,
			`UPDATE users SET full_name = $1, role = $2, is_active = $3, updated_at = now() WHERE id = $4`,
			nextFullName, nextRole, nextActive, id)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update user"})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{"message": "User updated successfully"})
}

func DeleteUser(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid user ID"})
		return
	}

	if selfID, ok := c.Get("user_id"); ok {
		if sid, ok := selfID.(int64); ok && sid == id {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot delete your own active account"})
			return
		}
	}

	// Jangan biarkan admin terakhir terhapus sendiri.
	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	var targetRole string
	var targetActive bool
	err = database.Pool.QueryRow(ctx,
		`SELECT role::text, is_active FROM users WHERE id = $1`, id).
		Scan(&targetRole, &targetActive)
	if err == pgx.ErrNoRows {
		c.JSON(http.StatusNotFound, gin.H{"error": "User not found"})
		return
	}
	if err == nil && targetRole == string(models.RoleAdmin) && targetActive {
		var adminCount int
		_ = database.Pool.QueryRow(ctx,
			`SELECT COUNT(*) FROM users WHERE role = 'ADMIN' AND is_active = true`).Scan(&adminCount)
		if adminCount <= 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot delete: at least one active ADMIN must remain"})
			return
		}
	}

	_, err = database.Pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete user"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "User deleted"})
}

func Login(c *gin.Context) {
	cfg := config.Load()
	var input models.LoginInput
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	var user models.User
	err := database.Pool.QueryRow(ctx,
		`SELECT id, username, password_hash, full_name, role, is_active, created_at, updated_at
		 FROM users WHERE username = $1`, input.Username).
		Scan(&user.ID, &user.Username, &user.PasswordHash, &user.FullName,
			&user.Role, &user.IsActive, &user.CreatedAt, &user.UpdatedAt)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid credentials"})
		return
	}

	if !user.IsActive {
		c.JSON(http.StatusForbidden, gin.H{"error": "Account is disabled"})
		return
	}

	if bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(input.Password)) != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid credentials"})
		return
	}

	_, _ = database.Pool.Exec(ctx,
		`UPDATE users SET last_login = now() WHERE id = $1`, user.ID)

	token, err := middleware.GenerateToken(user.ID, user.Username, string(user.Role), cfg.JWTExpiryHours)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate token"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"token": token,
		"user": gin.H{
			"id":         user.ID,
			"username":   user.Username,
			"full_name":  user.FullName,
			"role":       user.Role,
		},
	})
}

func Me(c *gin.Context) {
	userID, _ := c.Get("user_id")
	username, _ := c.Get("username")
	role, _ := c.Get("role")

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	var fullName string
	var lastLogin *time.Time
	err := database.Pool.QueryRow(ctx,
		`SELECT full_name, last_login FROM users WHERE id = $1`, userID).
		Scan(&fullName, &lastLogin)

	var lastLoginStr string
	if err == nil && lastLogin != nil {
		lastLoginStr = lastLogin.Format(time.RFC3339)
	}

	c.JSON(http.StatusOK, gin.H{
		"id":         userID,
		"username":   username,
		"full_name":  fullName,
		"role":       role,
		"last_login": lastLoginStr,
	})
}

func UpdateProfile(c *gin.Context) {
	var input struct {
		FullName string `json:"full_name"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	userID, _ := c.Get("user_id")
	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	_, err := database.Pool.Exec(ctx,
		`UPDATE users SET full_name = $1, updated_at = now() WHERE id = $2`,
		input.FullName, userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update profile"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message":   "Profil berhasil diperbarui.",
		"full_name": input.FullName,
	})
}

func ChangePassword(c *gin.Context) {
	var input struct {
		CurrentPassword string `json:"current_password" binding:"required"`
		NewPassword     string `json:"new_password" binding:"required,min=8"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	userID, _ := c.Get("user_id")

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	var hash string
	err := database.Pool.QueryRow(ctx,
		`SELECT password_hash FROM users WHERE id = $1`, userID).Scan(&hash)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "User not found"})
		return
	}

	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(input.CurrentPassword)) != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Current password is incorrect"})
		return
	}

	newHash, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to hash password"})
		return
	}

	_, err = database.Pool.Exec(ctx,
		`UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2`,
		newHash, userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update password"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Password updated successfully"})
}