<?php

namespace App\Http\Requests;

use App\Models\Project;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreProjectRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    public function rules(): array
    {
        return [
            'title' => ['required', 'string', 'max:255'],
            'description' => ['nullable', 'string'],
            'content_type' => ['nullable', 'string', Rule::in(Project::CONTENT_TYPES)],
            // Batch 23: optional workspace to create in. Membership
            // + role are checked in the controller (not a member ->
            // 422, member but viewer -> 403); omitted = the owner's
            // personal workspace.
            'workspace_id' => ['nullable', 'integer', 'exists:workspaces,id'],
        ];
    }
}
